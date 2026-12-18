import logger from '@adonisjs/core/services/logger'
import { type CodeMap as CodeMapFile, isRepoPath } from '@coreloom-uml/codemap'
import { REPOSITORY_SANDBOX } from '#app/assistant/constants/repository'
import { READ_FILE } from '#app/assistant/services/repository-commands'
import { CODE_SOURCE_VIEW_LIMITS } from '#app/code-maps/constants/code-map'
import type CodeMap from '#app/code-maps/models/code-map'
import { atCommit, SourceAbsence, sourceCommit } from '#app/code-maps/services/code-source'
import { isRepositoryPath } from '#app/github/services/github-api'
import { TokenFlow } from '#app/github/services/repository-token'
import type User from '#app/users/models/user'

/**
 * The code panel: one text file of the map's repository at the map's commit, whole or a range
 * of its lines, for the owner's session only (`GET /code-maps/:id/source`). It is read on demand
 * in a sandbox of its own, exactly as `readSource` reads (`atCommit`: `CLONE_AT`, then one
 * `READ_FILE`), and lives in the API only while the response is written: never stored, cached,
 * logged or traced, never sent to a model. The one log line holds the map's id, counts, the
 * outcome and a duration, never the path or the text.
 */

/** Why the file has no text in the answer. */
export const SourceViewAbsence = {
  NoRepository: SourceAbsence.NoRepository,
  NoCommit: SourceAbsence.NoCommit,
  /** GitHub refused, or the sandbox could not start or fetch the commit. */
  Unreadable: SourceAbsence.Unreadable,
  /** The sandbox gives no text: a binary or empty file, or none at that path at the commit. */
  NotText: 'not_text',
  /** Larger than `CODE_SOURCE_VIEW_LIMITS.fileBytes`. */
  TooLarge: 'too_large',
  /** The range starts past the file's last line. */
  OutOfRange: 'out_of_range',
} as const
export type SourceViewAbsence = (typeof SourceViewAbsence)[keyof typeof SourceViewAbsence]

/** Lines `from` to `to`, 1-based and inclusive. */
export type LineRange = { from: number; to: number }

/** What `RepositorySandbox.run` answers for a command past its timeout (`timeout`'s own code). */
const TIMED_OUT_EXIT_CODE = 124

export type SourceView =
  | {
      text: string
      /** The lines answered, 1-based and inclusive (`to` cut at the file's last line). */
      from: number
      to: number
      /** Lines of the whole file. */
      lineCount: number
      absence: null
    }
  | { text: null; absence: SourceViewAbsence }

/**
 * True when `path` has the shape of a file a map can hold and the sandbox's line takes
 * (`isRepoPath` of the map's format and `isRepositoryPath` of GitHub's): checked before the map
 * is read, so a malformed path never costs that read.
 */
export function isViewablePath(path: string): boolean {
  return isRepoPath(path) && isRepositoryPath(path)
}

/** True when `path` is a file of the map: a node of kind `file` keyed by it. */
export function isFileOfMap(map: CodeMapFile, path: string): boolean {
  if (!isViewablePath(path)) return false
  return map.nodes.some((node) => node.kind === 'file' && node.key === path)
}

/** The lines of a text, a last line break ending the last line rather than starting one. */
function linesOf(text: string): string[] {
  if (text === '') return []
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/**
 * Reads `path` (a file of the map, checked by the caller with `isFileOfMap`) at the map's
 * commit, whole or `range`. Never throws; logs one line without the path or the text.
 */
export async function viewSource(
  codeMap: CodeMap,
  user: User,
  path: string,
  range: LineRange | null,
): Promise<SourceView> {
  const started = performance.now()
  const answer = (view: SourceView, bytes: number) => {
    logger.info(
      {
        codeMapId: codeMap.id,
        ranged: range !== null,
        lines: view.absence === null ? view.to - view.from + 1 : 0,
        bytes,
        outcome: view.absence ?? 'read',
        durationMs: Math.round(performance.now() - started),
      },
      'code source view',
    )
    return view
  }
  const absent = (absence: SourceViewAbsence, bytes = 0) => answer({ text: null, absence }, bytes)

  const target = sourceCommit(codeMap)
  if (typeof target === 'string') return absent(target)

  const read = await atCommit(
    target,
    user,
    CODE_SOURCE_VIEW_LIMITS,
    TokenFlow.SourceView,
    async (sandbox, root) => {
      const file = await sandbox.run(
        READ_FILE,
        { REPO_ROOT: root, READ_PATH: path },
        CODE_SOURCE_VIEW_LIMITS.readTimeoutMs,
      )
      if (file.exitCode === REPOSITORY_SANDBOX.goneExitCode) return SourceAbsence.Unreadable
      if (file.exitCode === TIMED_OUT_EXIT_CODE) return SourceAbsence.Unreadable
      return file
    },
  )
  if (typeof read === 'string') return absent(read)
  // `READ_FILE` fails for a binary file (`grep -I`), an empty one or none at that path.
  if (read.exitCode !== 0) return absent(SourceViewAbsence.NotText)
  const bytes = Buffer.byteLength(read.output)
  if (bytes > CODE_SOURCE_VIEW_LIMITS.fileBytes) return absent(SourceViewAbsence.TooLarge, bytes)
  if (read.output.includes('\u0000')) return absent(SourceViewAbsence.NotText, bytes)

  const lines = linesOf(read.output)
  if (!range) {
    return answer(
      { text: read.output, from: 1, to: lines.length, lineCount: lines.length, absence: null },
      bytes,
    )
  }
  if (range.from > lines.length) return absent(SourceViewAbsence.OutOfRange, bytes)
  const to = Math.min(range.to, lines.length)
  return answer(
    {
      text: lines.slice(range.from - 1, to).join('\n'),
      from: range.from,
      to,
      lineCount: lines.length,
      absence: null,
    },
    bytes,
  )
}
