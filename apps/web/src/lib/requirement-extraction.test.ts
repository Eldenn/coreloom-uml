import { describe, expect, it } from 'vitest'

import {
  DOCUMENT_MAX_LENGTH,
  documentName,
  documentParts,
  mergeProposals,
  RATE_LIMIT_FALLBACK_MS,
  REQUIREMENT_EXTRACTION_LIMITS,
  retryAfterMs,
  splitDocument,
  statementKey,
} from './requirement-extraction'

describe('splitDocument', () => {
  it('keeps a short text whole, and answers no part for an empty one', () => {
    expect(splitDocument('One line.\nTwo lines.')).toEqual(['One line.\nTwo lines.'])
    expect(splitDocument('')).toEqual([])
  })

  it('cuts after a line break found in the second half of a part', () => {
    const text = `${'a'.repeat(7)}\n${'b'.repeat(10)}`
    expect(splitDocument(text, 10)).toEqual([`${'a'.repeat(7)}\n`, 'b'.repeat(10)])
  })

  it('cuts at the size when the only break is in the first half', () => {
    const text = `aa\n${'b'.repeat(20)}`
    const parts = splitDocument(text, 10)
    expect(parts[0]).toBe(`aa\n${'b'.repeat(7)}`)
    expect(parts.join('')).toBe(text)
  })

  it('never makes a part longer than the size, even with a break right after it', () => {
    // The character just past the first part is a line break.
    const text = `${'a'.repeat(10)}\n${'b'.repeat(5)}`
    const parts = splitDocument(text, 10)
    expect(parts.every((part) => part.length <= 10)).toBe(true)
    expect(parts.join('')).toBe(text)
  })

  it('loses no character over a long text', () => {
    const text = Array.from({ length: 4000 }, (_, i) => `Line ${String(i)} of the spec.`).join('\n')
    const parts = splitDocument(text)
    expect(parts.join('')).toBe(text)
    expect(parts.every((part) => part.length <= REQUIREMENT_EXTRACTION_LIMITS.partLength)).toBe(
      true,
    )
  })
})

describe('documentParts', () => {
  it('refuses a document longer than every part full', () => {
    expect(documentParts('a'.repeat(DOCUMENT_MAX_LENGTH + 1))).toBeNull()
  })

  it('takes a document of exactly every part full with no break', () => {
    expect(documentParts('a'.repeat(DOCUMENT_MAX_LENGTH))).toHaveLength(
      REQUIREMENT_EXTRACTION_LIMITS.parts,
    )
  })

  it('refuses a document that line breaks cut into more parts than the API takes', () => {
    const size = REQUIREMENT_EXTRACTION_LIMITS.partLength
    // Each part ends at a break three quarters in, so the whole needs more than 20 parts.
    const block = `${'a'.repeat(size * 0.75 - 1)}\n`
    const text = block.repeat(Math.floor(DOCUMENT_MAX_LENGTH / block.length))
    expect(text.length).toBeLessThanOrEqual(DOCUMENT_MAX_LENGTH)
    expect(documentParts(text)).toBeNull()
  })
})

describe('documentName', () => {
  it('trims, cuts at the limit, and answers null for nothing', () => {
    expect(documentName(' spec.md ')).toBe('spec.md')
    expect(documentName('   ')).toBeNull()
    expect(documentName(`${'x'.repeat(300)}.pdf`)).toHaveLength(
      REQUIREMENT_EXTRACTION_LIMITS.documentNameLength,
    )
  })
})

describe('statementKey', () => {
  it('sets case, quotes, dashes, spacing and punctuation aside', () => {
    expect(statementKey('Users can’t  delete — an “invoice”.')).toBe(
      statementKey("users can't delete - an invoice"),
    )
    expect(statementKey('Les factures sont archivées.')).toBe('les factures sont archivées')
  })
})

describe('mergeProposals', () => {
  const proposal = (statement: string) => ({ statement })

  it('adds new proposals in order and skips those seen before', () => {
    const first = mergeProposals([], new Set(), [proposal('A user logs in.'), proposal('B.')])
    expect(first.listed.map((p) => p.statement)).toEqual(['A user logs in.', 'B.'])
    expect(first.repeated).toBe(0)

    const second = mergeProposals(first.listed, first.seen, [
      proposal('a user LOGS in'),
      proposal('C.'),
    ])
    expect(second.listed.map((p) => p.statement)).toEqual(['A user logs in.', 'B.', 'C.'])
    expect(second.repeated).toBe(1)
  })

  it('skips a proposal dismissed or accepted earlier, which is no longer listed', () => {
    const first = mergeProposals([], new Set(), [proposal('A.')])
    // The owner dismissed it: the list is empty, its key stays seen.
    const second = mergeProposals([], first.seen, [proposal('A')])
    expect(second.listed).toEqual([])
    expect(second.repeated).toBe(1)
  })

  it('skips a repeat within the same part too', () => {
    const merged = mergeProposals([], new Set(), [proposal('A.'), proposal('a')])
    expect(merged.listed).toHaveLength(1)
    expect(merged.repeated).toBe(1)
  })
})

describe('retryAfterMs', () => {
  it('reads seconds', () => {
    expect(retryAfterMs('12')).toBe(12_000)
  })

  it('reads an HTTP date', () => {
    const now = Date.parse('2026-12-13T10:00:00Z')
    expect(retryAfterMs('Sun, 13 Dec 2026 10:00:30 GMT', now)).toBe(30_000)
  })

  it('waits a minute when the header is missing or unreadable', () => {
    expect(retryAfterMs(null)).toBe(RATE_LIMIT_FALLBACK_MS)
    expect(retryAfterMs('soon')).toBe(RATE_LIMIT_FALLBACK_MS)
  })

  it('caps a wait that makes no sense', () => {
    expect(retryAfterMs('86400')).toBe(RATE_LIMIT_FALLBACK_MS * 2)
  })
})
