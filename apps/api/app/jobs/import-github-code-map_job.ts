import db from '@adonisjs/lucid/services/db'
import { defaultGraphifyIgnore } from '@coreloom-uml/codemap'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { Job } from '@nemoventures/adonis-jobs'
import type { BullJobsOptions } from '@nemoventures/adonis-jobs/types'
import {
  CODE_MAP_LIMITS,
  CODE_MAPS_QUEUE,
  CodeMapSource,
  CodeMapStatus,
  GITHUB_IMPORT_FAILURES,
} from '#app/code-maps/constants/code-map'
import CodeMap from '#app/code-maps/models/code-map'
import { mapRepository } from '#app/code-maps/services/code-map-extraction'
import { pruneCodeMaps } from '#app/code-maps/services/code-map-pruning'
import { codeMapReady } from '#app/code-maps/services/code-map-ready'
import { deleteCodeMapFiles, storeCodeMapFile } from '#app/code-maps/services/code-map-storage'
import { readCodeMapValue } from '#app/code-maps/services/code-map-upload'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import { GithubFailure } from '#app/github/constants/github'
import { repositoryToken, revokeOnce, TokenFlow } from '#app/github/services/repository-token'
import { JobStopped, stoppable } from '#app/queue-jobs/services/job-stop'
import User from '#app/users/models/user'

/**
 * Maps a GitHub repository for a `pending` code map (`POST /projects/:id/code-maps/github`, or a
 * push the project follows): a sandbox clones it and runs graphify, then, with `code-graph` on for
 * the map's owner, our extractor (`mapRepository`); the map is checked and stored like an upload.
 * When the owner reads the repository through the GitHub App, an installation token is made here,
 * for this repository only and read only, handed to the sandbox's clone and revoked as soon as the
 * clone answered: it never reaches Redis, the database or a log. A repository that cannot be
 * mapped fails the map at once; a sandbox that cannot be reached is tried again, and fails the map
 * after the last attempt. An extractor that fails leaves graphify's map, stored with the reason in
 * `failureReason`. No model is called.
 */
/** A failed attempt worth retrying, with the reason the map gets after the last one. */
class ImportAttemptError extends Error {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message)
  }
}

export type ImportGithubCodeMapJobData = {
  codeMapId: number
}

export default class ImportGithubCodeMapJob extends Job<ImportGithubCodeMapJobData, void> {
  static defaultQueue = CODE_MAPS_QUEUE

  static options: BullJobsOptions = {
    attempts: 3,
    backoff: { type: 'exponential', delay: 30_000 },
    removeOnComplete: 100,
    removeOnFail: 100,
  }

  async process(): Promise<void> {
    await stoppable(this.job, (signal) => this.importMap(signal))
  }

  private async importMap(signal: AbortSignal): Promise<void> {
    const codeMap = await CodeMap.find(this.data.codeMapId)
    // Deleted meanwhile, already read, or not a GitHub map: nothing to do.
    if (!codeMap || codeMap.source !== CodeMapSource.Github) return
    if (codeMap.status === CodeMapStatus.Ready || codeMap.status === CodeMapStatus.Failed) return
    if (!codeMap.repositoryUrl) return this.markFailed(codeMap, GITHUB_IMPORT_FAILURES.not_found)

    codeMap.status = CodeMapStatus.Running
    await codeMap.save()

    const access = await repositoryToken(codeMap.userId, codeMap.repositoryUrl)
    if (access === GithubFailure.Denied)
      return this.markFailed(codeMap, GITHUB_IMPORT_FAILURES.githubAccess)
    if (typeof access === 'string') {
      throw new ImportAttemptError(
        `code map ${String(codeMap.id)}: GitHub unreachable`,
        GITHUB_IMPORT_FAILURES.githubUnreachable,
      )
    }

    let result: Awaited<ReturnType<typeof mapRepository>>
    const revoke = revokeOnce(access, TokenFlow.Import)
    const owner = await User.find(codeMap.userId)
    const extract = owner ? await isFeatureEnabled(FeatureFlagKey.CodeGraph, owner) : false
    try {
      result = await mapRepository({
        repository: codeMap.repositoryUrl,
        branch: codeMap.branch,
        ignore: defaultGraphifyIgnore(),
        extract,
        signal,
        ...(access ? { credential: { token: access.token, revoke } } : {}),
      })
    } finally {
      // Revoked right after the clone already; this covers a clone that never ran.
      await revoke()
    }
    if (!result.ok) {
      if (!result.retry) return this.markFailed(codeMap, GITHUB_IMPORT_FAILURES[result.code])
      // BullMQ tries again; `onFailed` fails the map after the last attempt.
      throw new ImportAttemptError(
        `code map ${String(codeMap.id)}: ${result.detail}`,
        GITHUB_IMPORT_FAILURES.unreachable,
      )
    }

    const branch = codeMap.branch ?? result.branch ?? undefined
    const read = readCodeMapValue(result.graph, {
      repository: codeMap.repositoryUrl,
      ...(branch ? { branch } : {}),
      commit: result.commit,
    })
    if (!read.ok) {
      const reason = `${GITHUB_IMPORT_FAILURES.refused}: ${read.problems.join(' ')}`
      return this.markFailed(codeMap, reason)
    }

    // The last point where a stop leaves nothing behind: the map is stored from here.
    signal.throwIfAborted()
    const { header } = read.map
    let storageKey: string
    try {
      storageKey = await storeCodeMapFile(codeMap.projectId, read.map)
    } catch (error) {
      throw new ImportAttemptError(
        `code map ${String(codeMap.id)}: ${(error as Error).message}`,
        GITHUB_IMPORT_FAILURES.storage,
      )
    }
    let dropped: (string | null)[] = []
    let ready: CodeMap | null = null
    try {
      ready = await db.transaction(async (trx) => {
        const row = await CodeMap.query({ client: trx }).where('id', codeMap.id).forUpdate().first()
        if (!row) return null
        row.merge({
          status: CodeMapStatus.Ready,
          // A map whose extractor failed is still ready: graphify's, with the reason.
          failureReason: result.note ?? null,
          branch: header.branch ?? null,
          commitSha: header.commit ?? null,
          extractor: header.extractor.name,
          extractorVersion: result.extracted ? header.extractor.version : result.version,
          nodeCount: header.nodeCount,
          edgeCount: header.edgeCount,
          storageKey,
        })
        await row.useTransaction(trx).save()
        dropped = await pruneCodeMaps(row.projectId, trx)
        return row
      })
      // The map was deleted while it was read: its file goes too.
      if (!ready) dropped = [storageKey]
    } catch (error) {
      await deleteCodeMapFiles([storageKey])
      throw error
    }
    await deleteCodeMapFiles(dropped)
    if (ready) await codeMapReady(ready, read.map)
    this.logger.info(
      { codeMapId: codeMap.id, nodes: header.nodeCount, edges: header.edgeCount },
      'GitHub code map stored',
    )
  }

  async onFailed(): Promise<void> {
    this.logger.error({ err: this.error, codeMapId: this.data.codeMapId }, 'GitHub code map failed')
    // A stopped import is never tried again, whatever attempts were left.
    if (!this.allAttemptsMade() && !(this.error instanceof JobStopped)) return
    const codeMap = await CodeMap.find(this.data.codeMapId)
    if (codeMap && codeMap.status !== CodeMapStatus.Ready) {
      const reason =
        this.error instanceof ImportAttemptError
          ? this.error.reason
          : this.error instanceof JobStopped
            ? GITHUB_IMPORT_FAILURES.stopped
            : GITHUB_IMPORT_FAILURES.unexpected
      await this.markFailed(codeMap, reason)
    }
  }

  private async markFailed(codeMap: CodeMap, reason: string): Promise<void> {
    codeMap.status = CodeMapStatus.Failed
    codeMap.failureReason = reason.slice(0, CODE_MAP_LIMITS.failureReason)
    await codeMap.save()
    this.logger.warn({ codeMapId: codeMap.id, reason }, 'GitHub code map could not be read')
  }
}
