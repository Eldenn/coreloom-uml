import { describe, expect, it } from 'vitest'

import {
  canHighlight,
  codePointOf,
  countHidden,
  HIGHLIGHT_LIMITS,
  visiblePieces,
} from '@/lib/code-text'

describe('visiblePieces', () => {
  it('cuts out every bidirectional control of a Trojan Source line', () => {
    // The CVE-2021-42574 example: an "early return" hidden in a comment by RLO … LRI … PDI.
    const line = 'if (isAdmin) {\u202E \u2066// Check if admin\u2069 \u2066 begin admins only */'
    const hidden = visiblePieces(line).flatMap((piece) =>
      'hidden' in piece ? [piece.codePoint] : [],
    )
    expect(hidden).toEqual(['U+202E', 'U+2066', 'U+2069', 'U+2066'])
    const kept = visiblePieces(line)
      .flatMap((piece) => ('text' in piece ? [piece.text] : []))
      .join('')
    expect(kept).not.toMatch(/[\u202A-\u202E\u2066-\u2069]/u)
  })

  it('cuts out zero-width, ZWJ, BOM, word joiner and tag characters, astral ones included', () => {
    const text = 'a\u200Bb\uFEFFc\u2060d\u{E0041}e\u200Df'
    expect(visiblePieces(text)).toEqual([
      { at: 0, text: 'a' },
      { at: 1, hidden: '\u200B', codePoint: 'U+200B' },
      { at: 2, text: 'b' },
      { at: 3, hidden: '\uFEFF', codePoint: 'U+FEFF' },
      { at: 4, text: 'c' },
      { at: 5, hidden: '\u2060', codePoint: 'U+2060' },
      { at: 6, text: 'd' },
      { at: 7, hidden: '\u{E0041}', codePoint: 'U+E0041' },
      { at: 9, text: 'e' },
      { at: 10, hidden: '\u200D', codePoint: 'U+200D' },
      { at: 11, text: 'f' },
    ])
    expect(countHidden(text)).toBe(5)
  })

  it('marks variation selectors (GlassWorm), an emoji’s U+FE0F included, and other fillers', () => {
    // GlassWorm hides a payload in variation selectors after a visible character.
    const text = 'a\uFE00\uFE0F\u{E0100}\u{E01EF}b\u034F\u180B\u180F\u{1D173}\u{1D17A}\u2065❤\uFE0F'
    const marks = visiblePieces(text).flatMap((piece) =>
      'hidden' in piece ? [piece.codePoint] : [],
    )
    expect(marks).toEqual([
      'U+FE00',
      'U+FE0F',
      'U+E0100',
      'U+E01EF',
      'U+034F',
      'U+180B',
      'U+180F',
      'U+1D173',
      'U+1D17A',
      'U+2065',
      'U+FE0F',
    ])
    expect(countHidden(text)).toBe(11)
  })

  it('gives a plain line back whole, and keeps other scripts as they are', () => {
    expect(visiblePieces('const café = "日本語 עברית"')).toEqual([
      { at: 0, text: 'const café = "日本語 עברית"' },
    ])
    expect(visiblePieces('')).toEqual([{ at: 0, text: '' }])
    expect(codePointOf('\u200E')).toBe('U+200E')
  })
})

describe('canHighlight', () => {
  it('colours ordinary code, not a huge answer or a very long line', () => {
    expect(canHighlight('const a = 1\nconst b = 2\n')).toBe(true)
    expect(canHighlight('x'.repeat(HIGHLIGHT_LIMITS.chars + 1))).toBe(false)
    expect(canHighlight(`ok\n${'y'.repeat(HIGHLIGHT_LIMITS.lineChars + 1)}\nok`)).toBe(false)
  })
})
