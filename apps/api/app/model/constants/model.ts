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
  /** The code key is the pattern: `app:apps/api`, `domain:apps/api/app/projects`. */
  Exact: 'exact',
  /** The code key starts with the pattern: `apps/api/app/projects/`, `route:apps/api `. */
  Prefix: 'prefix',
} as const
export type ModelCodeLinkMatch = (typeof ModelCodeLinkMatch)[keyof typeof ModelCodeLinkMatch]
export const MODEL_CODE_LINK_MATCHES = Object.values(ModelCodeLinkMatch)

/** The status an element gets when none is given. */
export const DEFAULT_MODEL_ELEMENT_STATUS = 'current' as const

/** The `code` of the 409 of a key change: a view already uses the new key for another box. */
export const ModelKeyChangeErrorCode = { KeyInUse: 'key_in_use' } as const

/** Bounds of an element's sheet beyond `MODEL_LIMITS`: the views it lists. */
export const MODEL_SHEET_LIMITS = { appearances: 200 } as const
