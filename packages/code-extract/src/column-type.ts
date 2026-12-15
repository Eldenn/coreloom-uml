/** Characters of a column type kept in a map; a longer one is replaced by what wrote it. */
export const COLUMN_TYPE_LENGTH = 64

/**
 * A column type as SQL writes it: words, with an optional list of numbers or words in brackets
 * and array marks (`varchar(255)`, `double precision`, `vector(1536)`, `text[]`). Anything else
 * a migration, an entity or a schema writes there (a quote, a comment, a whole statement) is not
 * kept as a type.
 */
const COLUMN_TYPE = /^[A-Za-z][A-Za-z0-9_ ]*(\([A-Za-z0-9_, ]*\))?(\[\])*$/

/** Whether `text` reads as a column type a map may hold. */
export function isColumnType(text: string): boolean {
  return text.length <= COLUMN_TYPE_LENGTH && COLUMN_TYPE.test(text)
}
