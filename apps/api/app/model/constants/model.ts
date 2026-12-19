/**
 * Column widths of the model's tables that `MODEL_LIMITS` (`@coreloom-uml/uml`) does not name:
 * the bounds of a value live there, these only size the columns of open lists (a kind, a shape, a
 * status), wide enough for a value added to the registry without a migration.
 */
export const MODEL_COLUMN_LENGTHS = {
  kind: 32,
  shape: 32,
  status: 32,
  interaction: 16,
  /** The width of `diagram_code_links.code_key`, above `CODE_MAP_LIMITS.key` of `packages/codemap`. */
  codeKeyPattern: 1300,
  match: 16,
} as const

/** How a code link's pattern matches the code keys of a code map. */
export const ModelCodeLinkMatch = {
  /**
   * The pattern is a code key of version 2 (`app:apps/api`, `domain:apps/api/app/projects`, a
   * file's path) and covers what lies inside it (`codeOwners` of `packages/codemap`). The only
   * match written today.
   */
  Exact: 'exact',
  /**
   * The code key starts with the pattern. Kept in the column's values for a later version, never
   * written: a route refuses it, and an accepted `link_code` sending it fails.
   */
  Prefix: 'prefix',
} as const
export type ModelCodeLinkMatch = (typeof ModelCodeLinkMatch)[keyof typeof ModelCodeLinkMatch]
export const MODEL_CODE_LINK_MATCHES = Object.values(ModelCodeLinkMatch)

/**
 * Bounds of the links from model elements to code: `perElement` patterns an element holds,
 * `listed` covered files and routes a coverage lists (with their counts), `candidates` answered by
 * the search and its query's `queryLength`, `suggestions` answered at most.
 */
export const MODEL_CODE_LINK_LIMITS = {
  perElement: 20,
  listed: 100,
  candidates: 50,
  queryLength: 200,
  suggestions: 100,
} as const

/**
 * What the process keeps of the code maps whose entities the graph badge reads (`edgeSliceOf` in
 * `element-code-links.ts`): the edge slices of at most `maps` maps and `edges` edges in all.
 */
export const EDGE_SLICE_CACHE_LIMITS = { maps: 8, edges: 200_000 } as const

/**
 * The `code` of a pattern refused by `PUT …/code-links` (422), for the web to say in the owner's
 * language: `invalid_pattern` (not `app:<folder>`, `domain:<folder>` or a file's path; `..`, an
 * absolute path, a backslash, a control character or too long), `pattern_held` (another element
 * of the project holds it; the message names that element).
 */
export const ModelCodeLinkErrorCode = {
  InvalidPattern: 'invalid_pattern',
  PatternHeld: 'pattern_held',
} as const
export type ModelCodeLinkErrorCode =
  (typeof ModelCodeLinkErrorCode)[keyof typeof ModelCodeLinkErrorCode]

/** The status an element gets when none is given. */
export const DEFAULT_MODEL_ELEMENT_STATUS = 'current' as const

/** The `code` of the 409 of a key change: a view already uses the new key for another box. */
export const ModelKeyChangeErrorCode = { KeyInUse: 'key_in_use' } as const

/** Bounds of an element's sheet beyond `MODEL_LIMITS`: the views it lists. */
export const MODEL_SHEET_LIMITS = { appearances: 200 } as const
