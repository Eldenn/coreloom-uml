import { describe, expect, it } from 'vitest'

import {
  activeRunId,
  draftOf,
  durationParts,
  EMPTY_DRAFT,
  type EvalTrial,
  isRunActive,
  isSubscriptionKind,
  knownFailureReason,
  pairTrials,
  runDurationMs,
  totalTokens,
  verdictStatus,
} from './convention-eval-results'

const NO_TOKENS = { input: 0, cachedInput: 0, cacheWrite: 0, output: 0 }

function trial(
  rule: string,
  condition: string,
  grades: { success: string | null; compliance: string | null },
  taskId = `${rule}-task`,
): EvalTrial {
  const { success, compliance } = grades
  return {
    id: Math.random(),
    taskId,
    rule: { slot: rule.split(':')[0] ?? rule, rule: rule.split(':')[1] ?? rule },
    condition,
    attempt: 1,
    success: success === null ? null : { verdict: success, reason: '' },
    compliance: compliance === null ? null : { verdict: compliance, reason: '' },
    errorReason: success === null ? 'agent_error' : null,
    tokens: NO_TOKENS,
    costUsd: null,
    durationMs: 1000,
    output: null,
    work: null,
    opinion: null,
    opinionFailure: null,
    ownerVerdict: null,
  }
}

describe('isRunActive', () => {
  it('asks again while queued or running only', () => {
    expect(isRunActive('queued')).toBe(true)
    expect(isRunActive('running')).toBe(true)
    for (const status of ['done', 'failed', 'cancelled', 'leaked'] as const)
      expect(isRunActive(status)).toBe(false)
  })
})

describe('pairTrials', () => {
  const at = (taskId: string, condition: string, attempt: number): EvalTrial => ({
    ...trial(
      'git.commit-messages:conventional',
      condition,
      { success: null, compliance: null },
      taskId,
    ),
    attempt,
  })

  it('groups the trials by task, none and full apart, in the order the tasks ran', () => {
    const pairs = pairTrials([
      at('commit', 'full', 1),
      at('branch', 'none', 1),
      at('commit', 'none', 1),
      at('branch', 'full', 1),
    ])
    expect(pairs.map((pair) => pair.taskId)).toEqual(['commit', 'branch'])
    expect(pairs[0]?.rule).toEqual({ slot: 'git.commit-messages', rule: 'conventional' })
    expect(pairs[0]?.none.map((t) => t.condition)).toEqual(['none'])
    expect(pairs[0]?.full.map((t) => t.condition)).toEqual(['full'])
  })

  it('keeps the three attempts of an old run in order', () => {
    const [pair] = pairTrials([
      at('commit', 'none', 3),
      at('commit', 'none', 1),
      at('commit', 'none', 2),
    ])
    expect(pair.none.map((t) => t.attempt)).toEqual([1, 2, 3])
  })

  it('puts a task with only a none trial in with an empty full', () => {
    expect(pairTrials([at('commit', 'none', 1)])).toEqual([
      expect.objectContaining({ taskId: 'commit', full: [] }),
    ])
  })
})

describe('the verdict controls', () => {
  const stored = { taskDone: 'yes', ruleFollowed: 'no' } as const
  const idle = { pending: false, failed: false }

  it('reads a stored verdict back as the draft, an unusable or missing one as empty', () => {
    expect(draftOf(stored)).toEqual(stored)
    expect(draftOf({ unusable: true })).toEqual(EMPTY_DRAFT)
    expect(draftOf(null)).toEqual(EMPTY_DRAFT)
  })

  it('says saved only when what is on screen is the stored verdict', () => {
    expect(verdictStatus({ draft: stored, stored, ...idle })).toBe('saved')
    expect(verdictStatus({ draft: EMPTY_DRAFT, stored: { unusable: true }, ...idle })).toBe(
      'unusable',
    )
    expect(verdictStatus({ draft: EMPTY_DRAFT, stored: null, ...idle })).toBe('waiting')
    expect(verdictStatus({ draft: { taskDone: 'no', ruleFollowed: 'no' }, stored, ...idle })).toBe(
      'unsaved',
    )
  })

  it('says saving while a save runs, never saved', () => {
    const draft = { taskDone: 'no', ruleFollowed: 'no' } as const
    expect(verdictStatus({ draft, stored, pending: true, failed: false })).toBe('saving')
  })

  it('asks for the second answer while only one is chosen', () => {
    const draft = { taskDone: 'yes', ruleFollowed: null } as const
    expect(verdictStatus({ draft, stored: null, ...idle })).toBe('partial')
  })

  it('after "Unusable" fails over a stored verdict, shows that verdict again and the failure', () => {
    const draft = draftOf(stored)
    expect(draft).toEqual(stored)
    expect(verdictStatus({ draft, stored, pending: false, failed: true })).toBe('failed')
  })

  it('after a changed answer fails, the stored answer is pressed again, so the change can be resent', () => {
    const draft = draftOf(stored)
    expect(draft.taskDone).toBe('yes')
    expect(verdictStatus({ draft, stored, pending: false, failed: true })).toBe('failed')
  })
})

describe('durations and tokens', () => {
  it('measures a run from its start to its end, or to now while it runs', () => {
    const startedAt = '2026-11-27T10:00:00.000Z'
    expect(runDurationMs({ startedAt: null, endedAt: null }, 0)).toBeNull()
    expect(
      runDurationMs({ startedAt, endedAt: '2026-11-27T10:12:30.000Z' }, Date.parse(startedAt)),
    ).toBe(750_000)
    expect(runDurationMs({ startedAt, endedAt: null }, Date.parse(startedAt) + 5000)).toBe(5000)
  })

  it('splits a duration into minutes and seconds', () => {
    expect(durationParts(750_400)).toEqual({ minutes: 12, seconds: 30 })
    expect(durationParts(59_600)).toEqual({ minutes: 1, seconds: 0 })
  })

  it('adds every price class of tokens', () => {
    expect(totalTokens({ input: 1, cachedInput: 20, cacheWrite: 300, output: 4000 })).toBe(4321)
  })
})

describe('knownFailureReason', () => {
  it('keeps the reasons the screen has words for', () => {
    expect(knownFailureReason('cap_reached')).toBe('cap_reached')
    expect(knownFailureReason('something_new')).toBeNull()
    expect(knownFailureReason(null)).toBeNull()
  })
})

describe('activeRunId', () => {
  it('picks the newest run still going, or none', () => {
    expect(
      activeRunId([
        { id: 9, status: 'done' },
        { id: 8, status: 'running' },
        { id: 7, status: 'queued' },
      ]),
    ).toBe(8)
    expect(activeRunId([{ id: 9, status: 'failed' }])).toBeNull()
    expect(activeRunId([])).toBeNull()
  })
})

describe('kinds', () => {
  it('prices the two subscriptions as equivalent cost', () => {
    for (const kind of ['claude-code', 'openai-codex']) expect(isSubscriptionKind(kind)).toBe(true)
    for (const kind of ['anthropic', 'openai', 'mistral', 'ollama', 'openai-compatible'])
      expect(isSubscriptionKind(kind)).toBe(false)
  })
})

describe('the failure reasons stay in step with the API', () => {
  it('has words for every EvalFailureReason the API declares', () => {
    // Copied from apps/api/app/convention-evals/constants/convention-evals.ts (EvalFailureReason),
    // which the web cannot import (it reads `#app/...`): change both together.
    const api = [
      'cap_reached',
      'time_limit',
      'leaked',
      'interrupted',
      'sandbox_unavailable',
      'runner_failed',
      'grading_failed',
      'agent_error',
      'agent_timeout',
      'credential_unavailable',
      'nothing_to_test',
    ]
    for (const reason of api) expect(knownFailureReason(reason)).toBe(reason)
  })
})

describe('runDurationMs, bad clocks', () => {
  it('never answers a negative duration (clock skew) nor NaN (bad date)', () => {
    expect(
      runDurationMs({ startedAt: '2026-11-27T10:00:10Z', endedAt: '2026-11-27T10:00:00Z' }, 0),
    ).toBe(0)
    expect(runDurationMs({ startedAt: 'not a date', endedAt: null }, 0)).toBeNull()
  })
})
