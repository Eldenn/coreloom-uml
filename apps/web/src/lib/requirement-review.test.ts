import { describe, expect, it } from 'vitest'

import {
  type Attempt,
  capProblem,
  evidencePlace,
  formatTokens,
  formatUsd,
  FRESH_ATTEMPT,
  linkPlace,
  type LoopStep,
  nextStep,
  openStop,
  refusedAnswer,
  renewalStop,
  renewedCap,
  reopenStep,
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

/** A fresh requirement in a loop that has not renewed its session yet. */
const first = (answer: Parameters<typeof nextStep>[0]) => nextStep(answer, FRESH_ATTEMPT, false)
const after = (step: LoopStep): Attempt => retriedAttempt(FRESH_ATTEMPT, step)

describe('nextStep', () => {
  it('goes on after a verdict', () => {
    expect(first({ kind: 'judged' })).toEqual({ action: 'next' })
  })

  it('stops at the cap, at a full or ended session, when the map is gone or the provider changed', () => {
    for (const code of ['cap_reached', 'review_full', 'ended', 'map_gone', 'provider_changed'])
      expect(first(refused(409, code))).toEqual({ action: 'stop', why: code })
  })

  it('reopens a sandbox gone once, then stops', () => {
    const answer = refused(409, 'sandbox_gone')
    const step = first(answer)
    expect(step).toEqual({ action: 'reopen' })
    expect(nextStep(answer, after(step), false)).toEqual({ action: 'stop', why: 'sandbox_gone' })
  })

  it('waits once for a busy session or a throttle, then stops', () => {
    for (const answer of [refused(409, 'busy'), refused(429)]) {
      const step = first(answer)
      expect(step).toEqual({ action: 'wait' })
      expect(nextStep(answer, after(step), false)).toEqual({ action: 'stop', why: 'busy' })
    }
  })

  it('asks a call short of time again once, then stops', () => {
    const answer = refused(503, 'out_of_time')
    const step = first(answer)
    expect(step).toEqual({ action: 'again' })
    expect(nextStep(answer, after(step), false)).toEqual({ action: 'stop', why: 'out_of_time' })
  })

  it('replaces a session too old once in the loop, then stops', () => {
    const answer = refused(409, 'expired')
    expect(first(answer)).toEqual({ action: 'renew' })
    expect(nextStep(answer, FRESH_ATTEMPT, true)).toEqual({ action: 'stop', why: 'expired' })
  })

  it('starts the requirement afresh in a new session', () => {
    const tried: Attempt = { reopened: true, retried: true, timedOut: true }
    expect(retriedAttempt(tried, { action: 'renew' })).toEqual(FRESH_ATTEMPT)
  })

  it('keeps one retry of each kind apart', () => {
    const waited = after({ action: 'wait' })
    expect(nextStep(refused(409, 'sandbox_gone'), waited, false)).toEqual({ action: 'reopen' })
    expect(nextStep(refused(503, 'out_of_time'), waited, false)).toEqual({ action: 'again' })
  })

  it('passes over a requirement with nothing to read', () => {
    expect(first(refused(409, 'no_links'))).toEqual({ action: 'skip', why: 'no_links' })
    expect(first(refused(422, 'nothing_read'))).toEqual({ action: 'skip', why: 'nothing_read' })
  })

  it('passes over a module a rule pass cannot find, and stops once the passes are spent', () => {
    expect(first(refused(404, 'module_not_found'))).toEqual({
      action: 'skip',
      why: 'module_not_found',
    })
    expect(first(refused(409, 'passes_full'))).toEqual({ action: 'stop', why: 'passes_full' })
  })

  it('stops on a provider failure, an unknown refusal or a lost request', () => {
    expect(first(refused(502, null, 'auth'))).toEqual({ action: 'stop', why: 'provider' })
    expect(first(refused(404))).toEqual({ action: 'stop', why: 'failed' })
    expect(first(refused(409, 'something_new'))).toEqual({ action: 'stop', why: 'failed' })
    expect(first({ kind: 'lost' })).toEqual({ action: 'stop', why: 'failed' })
  })
})

describe('reopenStep', () => {
  const reopened = after({ action: 'reopen' })

  it('asks the requirement again once a sandbox answered', () => {
    expect(reopenStep({ kind: 'judged' }, reopened, false)).toEqual({ action: 'again' })
  })

  it('replaces a session too old, once', () => {
    expect(reopenStep(refused(409, 'expired'), reopened, false)).toEqual({ action: 'renew' })
    expect(reopenStep(refused(409, 'expired'), reopened, true)).toEqual({
      action: 'stop',
      why: 'expired',
    })
  })

  it('waits once for another reopening or a throttle', () => {
    expect(reopenStep(refused(409, 'busy'), reopened, false)).toEqual({ action: 'wait' })
    expect(reopenStep(refused(429), reopened, false)).toEqual({ action: 'wait' })
    expect(
      reopenStep(refused(409, 'busy'), retriedAttempt(reopened, { action: 'wait' }), false),
    ).toEqual({ action: 'stop', why: 'busy' })
  })

  it('stops, never retried, when the account holds too many live sessions', () => {
    expect(reopenStep(refused(409, 'too_many_reviews'), reopened, false)).toEqual({
      action: 'stop',
      why: 'too_many_reviews',
    })
  })

  it('stops when the sandbox cannot be reopened', () => {
    expect(reopenStep(refused(503, 'sandbox_unavailable'), reopened, false)).toEqual({
      action: 'stop',
      why: 'sandbox_gone',
    })
    expect(reopenStep({ kind: 'lost' }, reopened, false)).toEqual({
      action: 'stop',
      why: 'sandbox_gone',
    })
  })
})

describe('openStop', () => {
  it('says why a session could not be opened, and never retries', () => {
    expect(openStop(refused(422, 'cap_below_call'))).toBe('cap_below_call')
    expect(openStop(refused(409, 'busy'))).toBe('opening_busy')
    expect(openStop(refused(429))).toBe('rate_limited')
    expect(openStop(refused(409, 'too_many_reviews'))).toBe('too_many_reviews')
    expect(openStop(refused(409, 'no_map'))).toBe('not_opened')
    expect(openStop({ kind: 'lost' })).toBe('not_opened')
  })
})

describe('renewalStop', () => {
  it('says why the session replacing an expired one could not be opened', () => {
    expect(renewalStop('cap_below_call')).toBe('cap_reached')
    expect(renewalStop('too_many_reviews')).toBe('too_many_reviews')
    expect(renewalStop('opening_busy')).toBe('expired')
    expect(renewalStop('not_opened')).toBe('expired')
  })
})

describe('renewedCap', () => {
  it('gives the new session what the owner’s cap has left, never more', () => {
    expect(renewedCap(5, 1.236)).toBe(3.76)
    expect(renewedCap(5, 6)).toBe(0)
    expect(renewedCap(undefined, 1)).toBeUndefined()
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
