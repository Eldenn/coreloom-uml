import { describe, expect, it } from 'vitest'

import {
  capProblem,
  evidencePlace,
  fitsInCap,
  formatTokens,
  formatUsd,
  FRESH_ATTEMPT,
  linkPlace,
  nextStep,
  refusedAnswer,
  retriedAttempt,
  shortCommit,
  sortLinks,
  sortVerdicts,
  verdictComment,
} from './requirement-review'

function refused(status: number, code: string | null = null, reason: string | null = null) {
  if (code !== null) return refusedAnswer(status, { error: { code } })
  return refusedAnswer(status, reason === null ? {} : { reason })
}

describe('nextStep', () => {
  it('goes on after a verdict', () => {
    expect(nextStep({ kind: 'judged' }, FRESH_ATTEMPT)).toEqual({ action: 'next' })
  })

  it('stops at the cap, at a full or ended session and when the map is gone', () => {
    for (const code of ['cap_reached', 'review_full', 'ended', 'map_gone'])
      expect(nextStep(refused(409, code), FRESH_ATTEMPT)).toEqual({ action: 'stop', why: code })
  })

  it('reopens a sandbox gone once, then stops', () => {
    const answer = refused(409, 'sandbox_gone')
    const first = nextStep(answer, FRESH_ATTEMPT)
    expect(first).toEqual({ action: 'reopen' })
    expect(nextStep(answer, retriedAttempt(FRESH_ATTEMPT, first))).toEqual({
      action: 'stop',
      why: 'sandbox_gone',
    })
  })

  it('waits once for a busy session or a throttle, then stops', () => {
    for (const answer of [refused(409, 'busy'), refused(429)]) {
      const first = nextStep(answer, FRESH_ATTEMPT)
      expect(first).toEqual({ action: 'wait' })
      expect(nextStep(answer, retriedAttempt(FRESH_ATTEMPT, first))).toEqual({
        action: 'stop',
        why: 'busy',
      })
    }
  })

  it('keeps one retry of each kind apart', () => {
    const waited = retriedAttempt(FRESH_ATTEMPT, { action: 'wait' })
    expect(nextStep(refused(409, 'sandbox_gone'), waited)).toEqual({ action: 'reopen' })
  })

  it('passes over a requirement with nothing to read', () => {
    expect(nextStep(refused(409, 'no_links'), FRESH_ATTEMPT)).toEqual({
      action: 'skip',
      why: 'no_links',
    })
    expect(nextStep(refused(422, 'nothing_read'), FRESH_ATTEMPT)).toEqual({
      action: 'skip',
      why: 'nothing_read',
    })
  })

  it('stops on a provider failure, an unknown refusal or a lost request', () => {
    expect(nextStep(refused(502, null, 'auth'), FRESH_ATTEMPT)).toEqual({
      action: 'stop',
      why: 'provider',
    })
    expect(nextStep(refused(404), FRESH_ATTEMPT)).toEqual({ action: 'stop', why: 'failed' })
    expect(nextStep(refused(409, 'something_new'), FRESH_ATTEMPT)).toEqual({
      action: 'stop',
      why: 'failed',
    })
    expect(nextStep({ kind: 'lost' }, FRESH_ATTEMPT)).toEqual({ action: 'stop', why: 'failed' })
  })
})

describe('refusedAnswer', () => {
  it('reads the code and the reason, and nothing else', () => {
    expect(refusedAnswer(409, { error: { message: 'x', code: 'busy' } })).toEqual({
      kind: 'refused',
      status: 409,
      code: 'busy',
      reason: null,
    })
    expect(refusedAnswer(502, { reason: 'auth' })).toMatchObject({ code: null, reason: 'auth' })
    expect(refusedAnswer(500, null)).toMatchObject({ code: null, reason: null })
    expect(refusedAnswer(409, { error: { code: 4 } })).toMatchObject({ code: null })
  })
})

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

  it('says whether the most a review may cost fits in the cap', () => {
    expect(fitsInCap(3, 5)).toBe(true)
    expect(fitsInCap(6, 5)).toBe(false)
    expect(fitsInCap(null, 5)).toBe(true)
    expect(fitsInCap(6, null)).toBe(true)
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
