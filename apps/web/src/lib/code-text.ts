// Characters of a source file that the code panel never lets the browser act on: they change the
// direction text is drawn in (bidirectional controls, the Trojan Source attack) or draw nothing at
// all (zero-width, invisible formatting, tag characters). Each is shown in their place as a visible
// mark naming its code point, so what is read is what the file holds. Pure, tested in Node.

/**
 * U+00AD soft hyphen, U+034F combining grapheme joiner, U+061C Arabic letter mark, U+115F/U+1160
 * Hangul fillers, U+17B4/U+17B5, U+180B–U+180F (Mongolian variation selectors and vowel
 * separator), U+200B–U+200F (zero-width, LRM, RLM), U+2028/U+2029 (line and paragraph
 * separators), U+202A–U+202E (embeddings and overrides), U+2060–U+206F (word joiner, invisible
 * operators, isolates, deprecated formatting; U+2065 included), U+3164 Hangul filler, U+FE00–U+FE0F
 * and U+E0100–U+E01EF (variation selectors: GlassWorm hides payloads in them; an emoji's U+FE0F is
 * marked too, code is not prose), U+FEFF (zero-width no-break space, BOM), U+FFA0, U+FFF9–U+FFFB
 * (interlinear annotations), U+1D173–U+1D17A (musical formatting) and the tag characters
 * U+E0000–U+E007F. The joiners and selectors that combine with the character before them are
 * written outside the main class (`no-misleading-character-class`).
 */
const HIDDEN =
  /[\u00AD\u061C\u115F\u1160\u180E\u200B\u200C\u200E\u200F\u2028-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0\uFFF9-\uFFFB\u{1D173}-\u{1D17A}\u{E0000}-\u{E007F}]|\u200D|\u17B4|\u17B5|\u034F|\u180B|\u180C|\u180D|\u180F|[\uFE00-\uFE0F]|[\u{E0100}-\u{E01EF}]/gu

/**
 * A piece of a line, with where it starts in it (`at`, a stable key): text as it is, or one hidden
 * character to show as its code point.
 */
export type VisiblePiece = { at: number } & (
  { text: string } | { hidden: string; codePoint: string }
)

/** `U+202E` for a character. */
export function codePointOf(char: string): string {
  return `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`
}

/** The text cut around each hidden character; a text without one comes back whole. */
export function visiblePieces(text: string): VisiblePiece[] {
  const pieces: VisiblePiece[] = []
  let at = 0
  for (const match of text.matchAll(HIDDEN)) {
    if (match.index > at) pieces.push({ at, text: text.slice(at, match.index) })
    pieces.push({ at: match.index, hidden: match[0], codePoint: codePointOf(match[0]) })
    at = match.index + match[0].length
  }
  if (at < text.length || pieces.length === 0) pieces.push({ at, text: text.slice(at) })
  return pieces
}

/** How many hidden characters `text` holds. */
export function countHidden(text: string): number {
  let count = 0
  for (const _ of text.matchAll(HIDDEN)) count += 1
  return count
}

/** Past either, the panel shows the text plain, without syntax colours. */
export const HIGHLIGHT_LIMITS = {
  /** Characters of the whole answer. */
  chars: 120_000,
  /** Characters of its longest line (a minified file, a data blob). */
  lineChars: 2_000,
} as const

/** Whether colouring `text` stays cheap: neither too long nor with a very long line. */
export function canHighlight(text: string): boolean {
  if (text.length > HIGHLIGHT_LIMITS.chars) return false
  let start = 0
  for (;;) {
    const end = text.indexOf('\n', start)
    const stop = end === -1 ? text.length : end
    if (stop - start > HIGHLIGHT_LIMITS.lineChars) return false
    if (end === -1) return true
    start = end + 1
  }
}
