import app from '@adonisjs/core/services/app'
import { GRAPHIFY_TESTED_VERSION, parseCodeMap } from '@coreloom-uml/codemap'
import { REPOSITORY_SANDBOX, REPOSITORY_TEMPLATE } from '#app/assistant/constants/repository'
import {
  CLONE,
  cloneKillSeconds,
  EXTRACT,
  extractFile,
  extractKillSeconds,
  MAP,
  MAP_EXIT,
  mapFile,
  writeCloneCredential,
} from '#app/assistant/services/repository-commands'
import RepositorySandbox, {
  type OpenRepositorySandbox,
} from '#app/assistant/services/repository-sandbox'
import {
  CODE_MAP_LIMITS,
  ExtractionError,
  GITHUB_IMPORT_FAILURES,
  GITHUB_IMPORT_LIMITS,
} from '#app/code-maps/constants/code-map'
import { inflate } from '#app/code-maps/services/code-map-storage'
import { parseGithubRepository } from '#app/code-maps/services/github-repository'
import { isCommitId } from '#app/github/services/github-api'
import { researchConfig } from '#app/research/services/research-config'

/**
 * Maps a GitHub repository in a sandbox of its own (`RepositorySandbox`, the assistant's): the
 * sandbox clones it (one commit), is cut off the network (`isolate`), runs graphify on the clone
 * and, when asked (`code-graph` on for the map's owner), our extractor on the clone and
 * graphify's graph: the fixed command lines `CLONE`, `MAP` and `EXTRACT`. Only one gzipped map
 * leaves it: the extractor's, else graphify's `graph.json`. The code never reaches this server. A
 * private repository comes with an installation token of the GitHub App, made for that one clone
 * (one repository, read only): written to a file the clone reads and removes at once
 * (`writeCloneCredential`), never graphify's nor the extractor's, and revoked as soon as the
 * clone answered (`credential.revoke`; the worker revokes it again on its way out). The sandbox is
 * killed whatever happens.
 */

export type ExtractionResult =
  | {
      ok: true
      /** graphify's `graph.json`, or, when `extracted`, the extractor's map (format version 2). */
      graph: unknown
      extracted: boolean
      /** Why the extractor's map is missing although it was asked for (`GITHUB_IMPORT_FAILURES`). */
      note?: string
      commit: string
      branch: string | null
      version: string
    }
  /** The repository cannot be mapped: trying again changes nothing. */
  | { ok: false; retry: false; code: ExtractionError }
  /** The sandbox could not be started or stopped answering: worth another attempt. */
  | { ok: false; retry: true; detail: string }

const refused = (code: ExtractionError) => ({ ok: false, retry: false, code }) as const
const again = (detail: string) => ({ ok: false, retry: true, detail }) as const

/** Whether this server can map a repository (`E2B_API_KEY`): GitHub import is off without. */
export function extractionConfigured(): boolean {
  return researchConfig() !== null
}

export async function mapRepository(request: {
  repository: string
  branch: string | null
  ignore: string
  /**
   * For a repository the owner reads through the GitHub App: an installation token and what
   * revokes it, called as soon as the clone answered (or could not start), before graphify runs.
   */
  credential?: { token: string; revoke: () => Promise<void> }
  /** Runs our extractor after graphify (`code-graph` on for the map's owner). */
  extract?: boolean
  /** Once aborted, the sandbox is killed, which ends the command it runs, and this throws. */
  signal?: AbortSignal
}): Promise<ExtractionResult> {
  const parsed = parseGithubRepository(request.repository)
  if (!parsed) return refused(ExtractionError.NotFound)
  const sandboxes = await app.container.make(RepositorySandbox)
  const sandbox = await sandboxes.create(GITHUB_IMPORT_LIMITS.sandboxTimeoutMs)
  if (!sandbox) return again('the sandbox could not be started')
  const root = REPOSITORY_SANDBOX.root
  const { signal } = request
  const onStop = () => void sandboxes.kill(sandbox.sandboxId)
  signal?.addEventListener('abort', onStop, { once: true })
  try {
    signal?.throwIfAborted()
    const credential = request.credential
    if (credential && !(await writeCloneCredential(sandbox, root, credential.token))) {
      await credential.revoke()
      return again('the sandbox stopped answering')
    }
    const cloned = await sandbox.run(
      CLONE,
      {
        REPO_ROOT: root,
        REPO_URL: `${parsed.url}.git`,
        REPO_BRANCH: request.branch ?? '',
        REPO_DEPTH: '1',
        ...cloneKillSeconds(GITHUB_IMPORT_LIMITS.cloneTimeoutMs),
      },
      GITHUB_IMPORT_LIMITS.cloneTimeoutMs,
    )
    // The clone is in, or failed: the token has no use left.
    await credential?.revoke()
    signal?.throwIfAborted()
    const commit = cloned.output.trim()
    const cloneFailure = failure(cloned.exitCode)
    if (cloneFailure) return cloneFailure
    // A private or missing repository asks for credentials, which are refused: not found.
    if (cloned.exitCode !== 0 || !isCommitId(commit)) return refused(ExtractionError.NotFound)

    // graphify and the extractor read code that may be hostile: never with a network.
    if (!(await sandbox.isolate())) return again('the sandbox could not be cut off the network')

    const mapped = await sandbox.run(
      MAP,
      { REPO_ROOT: root, MAP_IGNORE: request.ignore },
      GITHUB_IMPORT_LIMITS.mapTimeoutMs,
    )
    signal?.throwIfAborted()
    const mapFailure = failure(mapped.exitCode)
    if (mapFailure) return mapFailure
    if (mapped.exitCode === MAP_EXIT.tooManyFiles) return refused(ExtractionError.TooManyFiles)
    if (mapped.exitCode !== 0) return refused(ExtractionError.ExtractionFailed)
    const branchLine = mapped.output.trim()
    const branch =
      branchLine.length <= CODE_MAP_LIMITS.branch && /^[A-Za-z0-9._/-]+$/.test(branchLine)
        ? branchLine
        : null
    // The template pins it (`REPOSITORY_TEMPLATE`).
    const version = GRAPHIFY_TESTED_VERSION

    let note: string | undefined
    if (request.extract) {
      const extracted = await extractMap(sandbox, root)
      signal?.throwIfAborted()
      if ('gone' in extracted) return again('the sandbox stopped answering')
      if ('map' in extracted) {
        return { ok: true, graph: extracted.map, extracted: true, commit, branch, version }
      }
      note = extracted.note
    }

    const bytes = await sandbox.readFile(mapFile(root))
    if (!bytes) return again('the map could not be read from the sandbox')
    if (bytes.byteLength > GITHUB_IMPORT_LIMITS.graphBytes) return refused(ExtractionError.TooLarge)
    const graph = await readGzippedJson(bytes)
    if (!graph.ok) {
      return refused(graph.tooLarge ? ExtractionError.TooLarge : ExtractionError.ExtractionFailed)
    }
    return {
      ok: true,
      graph: graph.value,
      extracted: false,
      ...(note ? { note } : {}),
      commit,
      branch,
      version,
    }
  } finally {
    signal?.removeEventListener('abort', onStop)
    await sandboxes.kill(sandbox.sandboxId)
  }
}

async function readGzippedJson(
  bytes: Uint8Array,
): Promise<{ ok: true; value: unknown } | { ok: false; tooLarge: boolean }> {
  const inflated = await inflate(bytes)
  if (!inflated) return { ok: false, tooLarge: true }
  try {
    return { ok: true, value: JSON.parse(inflated.toString('utf8')) as unknown }
  } catch {
    return { ok: false, tooLarge: false }
  }
}

/**
 * Runs `EXTRACT` and reads back its map, checked by `parseCodeMap`: the map; `gone` when the
 * sandbox stopped answering; or the note saying why there is none, and the import goes on with
 * graphify's graph.
 */
async function extractMap(
  sandbox: OpenRepositorySandbox,
  root: string,
): Promise<{ map: unknown } | { gone: true } | { note: string }> {
  const extracted = await sandbox.run(
    EXTRACT,
    {
      REPO_ROOT: root,
      EXTRACTOR_BUNDLE: REPOSITORY_TEMPLATE.extractorPath,
      ...extractKillSeconds(GITHUB_IMPORT_LIMITS.extractTimeoutMs),
    },
    GITHUB_IMPORT_LIMITS.extractTimeoutMs,
  )
  if (extracted.exitCode === REPOSITORY_SANDBOX.goneExitCode) return { gone: true }
  if (
    extracted.exitCode === MAP_EXIT.extractTimeout ||
    extracted.exitCode === REPOSITORY_SANDBOX.timedOutExitCode
  ) {
    return { note: GITHUB_IMPORT_FAILURES.extractTimeout }
  }
  const failed = { note: GITHUB_IMPORT_FAILURES.extractFailed }
  if (extracted.exitCode !== 0) return failed
  const bytes = await sandbox.readFile(extractFile(root))
  if (!bytes || bytes.byteLength > GITHUB_IMPORT_LIMITS.graphBytes) return failed
  const map = await readGzippedJson(bytes)
  if (!map.ok || !parseCodeMap(map.value).ok) return failed
  return { map: map.value }
}

/** What an exit code says whichever command line answered it; null for the others. */
function failure(exitCode: number): ExtractionResult | null {
  if (exitCode === REPOSITORY_SANDBOX.goneExitCode) return again('the sandbox stopped answering')
  if (exitCode === REPOSITORY_SANDBOX.timedOutExitCode) return refused(ExtractionError.Timeout)
  // `CLONE` past `cloneMaxBytes`, `MAP` past `graphBytes`.
  if (exitCode === MAP_EXIT.tooLarge) return refused(ExtractionError.TooLarge)
  return null
}
