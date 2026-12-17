/** The text, or the text with the first number from 2 that none of `taken` is, within `max`. */
export function unusedName(
  text: string,
  separator: string,
  taken: readonly string[],
  max: number,
): string {
  for (let copy = 1; ; copy++) {
    const suffix = copy === 1 ? '' : `${separator}${copy}`
    const name = text.slice(0, max - suffix.length).replace(/[\s-]+$/, '') + suffix
    if (!taken.includes(name)) return name
  }
}

/** A slug from a name; one without a Latin letter or a digit gives none. */
export const slugOf = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'custom'
