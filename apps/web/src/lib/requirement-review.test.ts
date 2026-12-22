import { describe, expect, it } from 'vitest'

import {
  capProblem,
  evidencePlace,
  formatTokens,
  formatUsd,
  linkPlace,
  shortCommit,
  sortLinks,
  sortVerdicts,
  verdictComment,
} from './requirement-review'

describe('money and tokens', () => {
  it('writes dollars and tokens for the language', () => {
    expect(formatUsd(5, 'en')).toBe('$5.00')
    expect(formatUsd(0.125, 'en')).toBe('$0.13')
    expect(formatUsd(5, 'fr').replace(/\s/g, ' ')).toBe('5,00 $US')
    expect(formatTokens(2_000_000, 'en')).toBe('2,000,000')
  })

  it('checks a cap against the API’s bounds', () => {
    expect(capProblem(null, 0.5, 50)).toBe('missing')
    expect(capProblem(Number.NaN, 0.5, 50)).toBe('missing')
    expect(capProblem(0.4, 0.5, 50)).toBe('low')
    expect(capProblem(51, 0.5, 50)).toBe('high')
    expect(capProblem(0.5, 0.5, 50)).toBeNull()
    expect(capProblem(50, 0.5, 50)).toBeNull()
  })
})

describe('verdict texts', () => {
  it('writes a place with its lines', () => {
    expect(evidencePlace({ path: 'src/a.ts', fromLine: 12, toLine: 30 })).toBe('src/a.ts:12-30')
    expect(evidencePlace({ path: 'src/a.ts', fromLine: 4, toLine: 4 })).toBe('src/a.ts:4')
  })

  it('shortens a commit', () => {
    expect(shortCommit('0123456789abcdef')).toBe('0123456')
  })

  it('says where a linked node is', () => {
    const node = { path: 'src/a.ts', line: 3 }
    expect(linkPlace({ codeKey: 'src/a.ts#f', node }, 'gone')).toBe('src/a.ts:3')
    expect(linkPlace({ codeKey: 'k', node: { ...node, line: null } }, 'gone')).toBe('src/a.ts')
    expect(linkPlace({ codeKey: 'k', node: { path: null, line: null } }, 'gone')).toBe('k')
    expect(linkPlace({ codeKey: 'k', node: null }, 'gone')).toBe('k · gone')
  })

  it('adds what is missing after the comment', () => {
    expect(verdictComment('Mostly there.', [], 'Missing')).toBe('Mostly there.')
    expect(verdictComment('Mostly there.', ['A', 'B'], 'Missing')).toBe(
      'Mostly there.\n\nMissing\n• A\n• B',
    )
    expect(verdictComment('', ['A'], 'Missing')).toBe('Missing\n• A')
  })
})

describe('order', () => {
  it('lists confirmed links first, then proposed, then dismissed', () => {
    const links = [
      { state: 'dismissed' as const, codeKey: 'a' },
      { state: 'proposed' as const, codeKey: 'b' },
      { state: 'confirmed' as const, codeKey: 'c' },
      { state: 'proposed' as const, codeKey: 'a' },
    ]
    expect(sortLinks(links).map((link) => `${link.state}:${link.codeKey}`)).toEqual([
      'confirmed:c',
      'proposed:a',
      'proposed:b',
      'dismissed:a',
    ])
  })

  it('lists open verdicts first, stale first, then the newest', () => {
    const verdicts = [
      { id: 1, resolution: 'done' as const, stale: true, updatedAt: '2026-12-03' },
      { id: 2, resolution: 'open' as const, stale: false, updatedAt: '2026-12-02' },
      { id: 3, resolution: 'open' as const, stale: true, updatedAt: '2026-12-01' },
      { id: 4, resolution: 'open' as const, stale: false, updatedAt: '2026-12-04' },
    ]
    expect(sortVerdicts(verdicts).map((verdict) => verdict.id)).toEqual([3, 4, 2, 1])
  })
})
