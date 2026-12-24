import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { CodeMap as CodeMapValue } from '@coreloom-uml/codemap'
import {
  type RequirementVerdictResult,
  type VerdictExcerpt,
  type VerdictFile,
  type VerdictNode,
  verdictExcerpts,
} from '@coreloom-uml/llm'
import { DateTime } from 'luxon'
import { REPOSITORY_SANDBOX } from '#app/assistant/constants/repository'
import { READ_FILE } from '#app/assistant/services/repository-commands'
import type { OpenRepositorySandbox } from '#app/assistant/services/repository-sandbox'
import type CodeMap from '#app/code-maps/models/code-map'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { readCodeMapFile } from '#app/code-maps/services/code-map-storage'
import { parseGithubRepository } from '#app/code-maps/services/github-repository'
import { GITHUB_SOURCE_LIMITS } from '#app/github/constants/github'
import { isRepositoryPath } from '#app/github/services/github-api'
import { findOwnedProject } from '#app/projects/services/owned-project'
import { RequirementLinkState } from '#app/requirement-verdicts/constants/requirement-code-links'
import {
  REQUIREMENT_REVIEW_LIMITS,
  REQUIREMENT_VERDICT_LOCK_SPACE,
  RequirementVerdictResolution,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementCodeLink from '#app/requirement-verdicts/models/requirement-code-link'
import type RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import RequirementVerdict, {
  type ReadNode,
} from '#app/requirement-verdicts/models/requirement-verdict'
import type { LinkNode } from '#app/requirement-verdicts/services/linkable-nodes'
import { VERDICT_CALL } from '#app/requirement-verdicts/services/review-cost'
import { settleCall } from '#app/requirement-verdicts/services/review-spend'
import type { RequirementVerdictOutput } from '#app/requirement-verdicts/validators/requirement-reviews-output'
import Requirement from '#app/requirements/models/requirement'
import type User from '#app/users/models/user'

/*
 * Verdicts on requirements: what a session reads for one (`readForVerdict`, the files of the
 * confirmed nodes, with `READ_FILE` only, in the session's sandbox) and what it keeps
 * (`storeVerdict`): the verdict, the cleaned comment, evidence as path and lines, and what was
 * read: the content hash of each file sent and of each node read in it. A verdict becomes stale
 * with a new map (`markStaleVerdicts`), or with a change of what it judged of its requirement: the
 * statement, the measure, the confirmed links (`markVerdictStale`). Those changes and the verdicts
 * are written one at a time per project (`lockProjectVerdicts`), so a verdict stored during any of
 * them is compared with it either way. The source itself lives in the request only: never a row, a
 * log, a trace or an answer.
 */

export const REQUIREMENT_VERDICT_NOT_FOUND = {
  error: { message: 'Requirement verdict not found' },
} as const

/** Graph kinds whose path is a folder: nothing of theirs is read. */
const FOLDER_KINDS: ReadonlySet<string> = new Set(['domain', 'module'])

/** What a verdict reads: the excerpts sent, and what was read with its content hash. */
export type VerdictReading = { excerpts: VerdictExcerpt[]; readNodes: ReadNode[] }

/** A linked node that names a file of the repository. */
export type ReadableNode = { key: string; node: LinkNode & { path: string } }

/** The linked nodes that name a file of the repository, in the order of the links. */
export function readableNodes(linked: readonly { key: string; node: LinkNode }[]): ReadableNode[] {
  return linked.flatMap(({ key, node }) =>
    node.path !== undefined && !FOLDER_KINDS.has(node.kind) && isRepositoryPath(node.path)
      ? [{ key, node: node as LinkNode & { path: string } }]
      : [],
  )
}

/**
 * Takes the project's verdict lock for the rest of `trx`: always before any row lock (the
 * requirement's, then its links', then its verdict's), so that two writers cannot deadlock.
 */
export async function lockProjectVerdicts(
  projectId: number,
  trx: TransactionClientContract,
): Promise<void> {
  await trx.rawQuery('select pg_advisory_xact_lock(?, ?)', [
    REQUIREMENT_VERDICT_LOCK_SPACE,
    projectId,
  ])
}

/**
 * What a verdict records of what it read: for each file sent, its `file` node's content hash
 * (the file's key is its path; null when the map has none), and for each linked node read in a
 * file sent, the hash of the node read (its own, or its `readKey`'s: a process's entry, an
 * entity's model) when the map has one. Hashes as stored (keyed per project). Pure.
 */
export function readNodesOf(
  readable: readonly ReadableNode[],
  sentPaths: ReadonlySet<string>,
  map: CodeMapValue,
): ReadNode[] {
  const hashes = new Map(map.nodes.map((node) => [node.key, node.contentHash ?? null]))
  const recorded = new Map<string, string | null>()
  for (const path of sentPaths) recorded.set(path, hashes.get(path) ?? null)
  for (const { key, node } of readable) {
    if (!sentPaths.has(node.path)) continue
    const read = node.readKey ?? key
    const hash = hashes.get(read) ?? null
    if (hash !== null && !recorded.has(read)) recorded.set(read, hash)
  }
  return [...recorded].map(([codeKey, contentHash]) => ({ codeKey, contentHash }))
}

/**
 * Reads `paths` in the session's sandbox, one `READ_FILE` each within `readTimeoutMs`: the text
 * files that answered (within `GITHUB_SOURCE_LIMITS.fileBytes`, no NUL byte), or `gone` when the
 * sandbox answers for none. The only way a review reads the repository.
 */
export async function readReviewFiles(
  sandbox: OpenRepositorySandbox,
  paths: readonly string[],
): Promise<VerdictFile[] | 'gone'> {
  const answers = await Promise.all(
    paths.map((path) =>
      sandbox.run(
        READ_FILE,
        { REPO_ROOT: REPOSITORY_SANDBOX.root, READ_PATH: path },
        REQUIREMENT_REVIEW_LIMITS.readTimeoutMs,
      ),
    ),
  )
  if (answers.every((answer) => answer.exitCode === REPOSITORY_SANDBOX.goneExitCode)) return 'gone'
  return answers.flatMap((answer, index) =>
    answer.exitCode === 0 &&
    Buffer.byteLength(answer.output) <= GITHUB_SOURCE_LIMITS.fileBytes &&
    !answer.output.includes('\u0000')
      ? [{ path: paths[index] as string, text: answer.output }]
      : [],
  )
}

/**
 * Reads the files of `readable` in the session's sandbox (`readReviewFiles`), at most
 * `filesPerRequirement`, and builds the excerpts sent (`verdictExcerpts`, within
 * `bytesPerRequirement`). `gone` when the sandbox answers for none.
 */
export async function readForVerdict(
  sandbox: OpenRepositorySandbox,
  readable: readonly ReadableNode[],
  map: CodeMapValue,
): Promise<VerdictReading | 'gone'> {
  const paths = [...new Set(readable.map(({ node }) => node.path))].slice(
    0,
    REQUIREMENT_REVIEW_LIMITS.filesPerRequirement,
  )
  const files = await readReviewFiles(sandbox, paths)
  if (files === 'gone') return 'gone'
  const nodes: VerdictNode[] = readable.map(({ node }) => ({
    path: node.path,
    ...(node.line !== undefined ? { line: node.line } : {}),
  }))
  const excerpts = verdictExcerpts(files, nodes, {
    maxBytes: REQUIREMENT_REVIEW_LIMITS.bytesPerRequirement,
    maxFiles: REQUIREMENT_REVIEW_LIMITS.filesPerRequirement,
  })
  const sent = new Set(excerpts.map((excerpt) => excerpt.path))
  return { excerpts, readNodes: readNodesOf(readable, sent, map) }
}

/** A map as staleness reads it: its commit and its content hashes (keyed per project). */
export type MapHashes = { commit: string | null; hashes: ReadonlyMap<string, string | null> }

/** The commit and hashes of a stored map, or of a map as received once keyed. */
export function mapHashes(map: CodeMapValue): MapHashes {
  return {
    commit: map.header.commit ?? null,
    hashes: new Map(map.nodes.map((node) => [node.key, node.contentHash ?? null])),
  }
}

/**
 * Whether the code a verdict read may differ in `map`: never when `map` is of the verdict's
 * commit; otherwise when anything it recorded is missing from `map`, has another hash, or has
 * none on either side (a map without hashes cannot tell it unchanged). Pure.
 */
export function verdictStale(
  verdict: { commit: string; readNodes: readonly ReadNode[] },
  map: MapHashes,
): boolean {
  if (map.commit !== null && map.commit === verdict.commit) return false
  return verdict.readNodes.some(({ codeKey, contentHash }) => {
    const now = map.hashes.get(codeKey)
    return contentHash === null || now === undefined || now === null || now !== contentHash
  })
}

/** The newest ready map as a verdict is judged against: none, the session's own, or another. */
export type NewestMap = { id: number | null; map: MapHashes | null }

/**
 * The project's newest ready map for a verdict of `review`: its id, and its hashes only when it
 * is another map than the session's (the session's needs none: a verdict on it is current).
 */
export async function newestMapFor(review: RequirementReview): Promise<NewestMap> {
  const latest = await latestReadyCodeMap(review.projectId)
  if (!latest?.storageKey) return { id: null, map: null }
  if (latest.id === review.codeMapId) return { id: latest.id, map: null }
  return { id: latest.id, map: mapHashes(await readCodeMapFile(latest.storageKey)) }
}

/** What a verdict was asked on: the requirement as sent, and the code keys of its confirmed links. */
export type JudgedRequirement = {
  id: number
  projectId: number
  userId: number
  statement: string
  measure: string | null
  confirmedKeys: readonly string[]
}

/** Whether the requirement stored now is another than the one judged; under the verdict lock. */
async function changedSinceJudged(
  judged: JudgedRequirement,
  trx: TransactionClientContract,
): Promise<boolean> {
  const stored = await Requirement.query({ client: trx }).where('id', judged.id).first()
  if (stored?.statement !== judged.statement || stored.measure !== judged.measure) return true
  const links = await RequirementCodeLink.query({ client: trx })
    .where('requirementId', judged.id)
    .where('state', RequirementLinkState.Confirmed)
    .select('codeKey')
  const confirmed = new Set(links.map((link) => link.codeKey))
  return (
    confirmed.size !== judged.confirmedKeys.length ||
    judged.confirmedKeys.some((key) => !confirmed.has(key))
  )
}

/**
 * Settles the call's reservation and stores the requirement's verdict in one transaction,
 * replacing the one before (same row, resolution open again), under the project's verdict lock
 * and the session's row lock. `newest` was read before the call (`newestMapFor`); under the lock
 * only its id is checked again, and the map read again only when a newer one became ready during
 * the call. Not stale on the session's own map; against another, `verdictStale`; with no ready
 * map left, or when the requirement or its confirmed links changed during the call, stale.
 */
export async function storeVerdict(
  review: RequirementReview,
  requirement: JudgedRequirement,
  result: RequirementVerdictResult,
  readNodes: readonly ReadNode[],
  newestBefore: NewestMap,
): Promise<{ review: RequirementReview; verdict: RequirementVerdict }> {
  return db.transaction(async (trx) => {
    await lockProjectVerdicts(review.projectId, trx)
    const latest = await latestReadyCodeMap(review.projectId)
    const newest =
      (latest?.id ?? null) === newestBefore.id ? newestBefore : await newestMapFor(review)
    const codeStale =
      newest.id === null
        ? true
        : newest.map === null
          ? false
          : verdictStale({ commit: review.commit, readNodes }, newest.map)
    const stale = codeStale || (await changedSinceJudged(requirement, trx))
    const settled = await settleCall(review.id, result.usage, VERDICT_CALL, trx)
    const fields = {
      projectId: requirement.projectId,
      userId: requirement.userId,
      requirementId: requirement.id,
      reviewId: review.id,
      codeMapId: review.codeMapId,
      repositoryUrl: review.repositoryUrl,
      commit: review.commit,
      verdict: result.verdict,
      comment: result.comment,
      missing: result.missing,
      evidence: result.evidence,
      readNodes: [...readNodes],
      providerKind: review.providerKind,
      providerModel: review.providerModel,
      resolution: RequirementVerdictResolution.Open,
      staleAt: stale ? DateTime.now() : null,
    }
    const existing = await RequirementVerdict.query({ client: trx })
      .where('requirementId', requirement.id)
      .forUpdate()
      .first()
    if (existing) {
      existing.useTransaction(trx).merge(fields)
      await existing.save()
      return { review: settled, verdict: existing }
    }
    const verdict = await RequirementVerdict.create(fields, { client: trx })
    return { review: settled, verdict }
  })
}

/**
 * After a new ready map of the project (`map`, its hashes keyed as stored): every verdict still
 * current whose read code may differ in it (`verdictStale`) becomes stale, under the project's
 * verdict lock. Only for the project's newest ready map, checked under the lock. Answers how
 * many did.
 */
export async function markStaleVerdicts(codeMap: CodeMap, map: CodeMapValue): Promise<number> {
  const hashes = mapHashes(map)
  return db.transaction(async (trx) => {
    await lockProjectVerdicts(codeMap.projectId, trx)
    const latest = await latestReadyCodeMap(codeMap.projectId)
    if (latest?.id !== codeMap.id) return 0
    const verdicts = await RequirementVerdict.query({ client: trx })
      .where('projectId', codeMap.projectId)
      .whereNull('staleAt')
      .select('id', 'commit', 'readNodes')
    const stale = verdicts.filter((verdict) => verdictStale(verdict, hashes))
    if (stale.length) {
      await RequirementVerdict.query({ client: trx })
        .whereIn(
          'id',
          stale.map((verdict) => verdict.id),
        )
        .update({ staleAt: new Date(), updatedAt: new Date() })
    }
    return stale.length
  })
}

/**
 * What the requirement's verdict judged changed in `trx`, which holds the project's verdict lock:
 * the verdict becomes stale, unless it already is or there is none.
 */
export async function markVerdictStale(
  requirementId: number,
  trx: TransactionClientContract,
): Promise<void> {
  await RequirementVerdict.query({ client: trx })
    .where('requirementId', requirementId)
    .whereNull('staleAt')
    .update({ staleAt: new Date(), updatedAt: new Date() })
}

/** A line range of a file at a commit on GitHub; null for a repository that is not github.com. */
export function evidenceUrl(
  repositoryUrl: string,
  commit: string,
  evidence: { path: string; fromLine: number; toLine: number },
): string | null {
  const repository = parseGithubRepository(repositoryUrl)
  if (!repository) return null
  const path = evidence.path.split('/').map(encodeURIComponent).join('/')
  const lines =
    evidence.fromLine === evidence.toLine
      ? `L${String(evidence.fromLine)}`
      : `L${String(evidence.fromLine)}-L${String(evidence.toLine)}`
  return `${repository.url}/blob/${commit}/${path}#${lines}`
}

/** The one way a verdict leaves the API: evidence as pointers, with their GitHub links. */
export function serializeVerdict(verdict: RequirementVerdict): RequirementVerdictOutput {
  return {
    id: verdict.id,
    requirementId: verdict.requirementId,
    reviewId: verdict.reviewId,
    codeMapId: verdict.codeMapId,
    commit: verdict.commit,
    verdict: verdict.verdict,
    comment: verdict.comment,
    missing: verdict.missing,
    evidence: verdict.evidence.map((item) => ({
      path: item.path,
      fromLine: item.fromLine,
      toLine: item.toLine,
      url: evidenceUrl(verdict.repositoryUrl, verdict.commit, item),
    })),
    provider: { kind: verdict.providerKind, model: verdict.providerModel },
    resolution: verdict.resolution,
    stale: verdict.staleAt !== null,
    createdAt: verdict.createdAt.toISO() ?? '',
    updatedAt: verdict.updatedAt.toISO() ?? '',
  }
}

/** The verdict with this id if `user` owns its project, else null: callers answer 404. */
export async function findOwnedVerdict(id: number, user: User): Promise<RequirementVerdict | null> {
  const verdict = await RequirementVerdict.find(id)
  if (!verdict) return null
  return (await findOwnedProject(verdict.projectId, user)) ? verdict : null
}
