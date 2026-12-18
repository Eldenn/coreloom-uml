import type { SourceViewAbsence } from '#app/code-maps/services/code-source-view'

/**
 * JSON shape of `GET /code-maps/:id/source`: the file's text (whole, or the lines asked for), or
 * why it has none. The one answer of the API that holds source code: sent with
 * `Cache-Control: no-store`, never stored or cached.
 */
export type CodeSourceViewOutput = {
  codeMapId: number
  path: string
  /** The commit the file was read at, as the map names it; null for a map without one. */
  commitSha: string | null
} & (
  | {
      text: string
      /** The lines answered, 1-based and inclusive: 1 to `lineCount` for a whole file. */
      from: number
      to: number
      /** Lines of the whole file. */
      lineCount: number
      absence: null
    }
  | { text: null; absence: SourceViewAbsence }
)
