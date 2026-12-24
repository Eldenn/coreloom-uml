/*
 * What one prompt carries of a project's lists: the first items that fit, in the order given (the
 * caller puts first what matters most), then how many were left out.
 */

/** The requirements one prompt carries, in characters. */
export const REQUIREMENTS_PROMPT_MAX_LENGTH = 12_000
/** The requirements that stand next to decisions in one text, which keep the rest of its room. */
export const DESIGN_REQUIREMENTS_MAX_LENGTH = 8_000

/** The items that fit in `room` characters, from the first one, as `lengthOf` measures them. */
export function fittingItems<T>(
  items: readonly T[],
  room: number,
  lengthOf: (item: T) => number,
): T[] {
  let used = 0
  const kept: T[] = []
  for (const item of items) {
    used += lengthOf(item)
    if (used > room) break
    kept.push(item)
  }
  return kept
}

/** The lines that fit in `room` characters, then how many did not. */
export function fitting(lines: readonly string[], room: number): string {
  const kept = fittingItems(lines, room, (line) => line.length)
  const left = lines.length - kept.length
  return kept.join('') + (left > 0 ? `(${String(left)} more not sent)\n` : '')
}
