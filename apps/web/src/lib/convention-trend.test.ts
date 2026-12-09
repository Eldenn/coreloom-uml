// The chart's rows: the rates per view, nothing judged as no rate, the marks and the rule filter.
import { describe, expect, it } from 'vitest'

import { type ConventionTrendPoint, trendRows, trendRuleKey, trendRules } from './convention-trend'

const counts = (
  ruleJudged: number,
  ruleFollowed: number,
  taskJudged: number,
  taskDone: number,
) => ({
  ruleJudged,
  ruleFollowed,
  taskJudged,
  taskDone,
})
const NOTHING = counts(0, 0, 0, 0)
const commits = { slot: 'git.commit-messages', rule: 'conventional' }
const pnpm = { slot: 'tooling.package-manager', rule: 'pnpm' }

const point = (runId: number, over: Partial<ConventionTrendPoint> = {}): ConventionTrendPoint => ({
  runId,
  endedAt: `2026-12-0${String(runId)}T10:00:00.000Z`,
  configRevision: 1,
  providerKind: 'mistral',
  model: 'mistral-small-2603',
  taskSet: 'a'.repeat(64),
  costUsd: 0.25,
  waiting: 0,
  byRule: [
    { ...commits, none: counts(2, 0, 2, 2), full: counts(2, 2, 2, 1) },
    { ...pnpm, none: counts(2, 1, 1, 0), full: counts(2, 2, 1, 1) },
  ],
  ...over,
})

describe('trendRows', () => {
  it('gives each view its rate, over every rule', () => {
    expect(trendRows([point(1)], 'ruleFollowed', null)).toEqual([
      { runId: 1, date: '2026-12-01T10:00:00.000Z', none: 1 / 4, full: 1, marks: [], waiting: 0 },
    ])
    expect(trendRows([point(1, { waiting: 2 })], 'cost', null)[0]?.waiting).toBe(2)
    const [taskDone] = trendRows([point(1)], 'taskDone', null)
    expect([taskDone.none, taskDone.full]).toEqual([2 / 3, 2 / 3])
    const [cost] = trendRows([point(1)], 'cost', null)
    expect([cost.none, cost.full]).toEqual([null, 0.25])
  })

  it('gives no rate where nothing is judged', () => {
    const empty = point(1, { byRule: [{ ...commits, none: NOTHING, full: counts(1, 1, 0, 0) }] })
    expect(trendRows([empty], 'ruleFollowed', null)[0]).toMatchObject({ none: null, full: 1 })
    expect(trendRows([empty], 'taskDone', null)[0]).toMatchObject({ none: null, full: null })
  })

  it('marks a changed revision, model or task set, never the first point', () => {
    const rows = trendRows(
      [
        point(1),
        point(2),
        point(3, { configRevision: 2 }),
        point(4, { configRevision: 2, model: 'mistral-medium-2603' }),
        point(5, { configRevision: 2, model: 'mistral-medium-2603', taskSet: 'b'.repeat(64) }),
        point(6, { configRevision: 3, providerKind: 'anthropic', taskSet: 'c'.repeat(64) }),
      ],
      'ruleFollowed',
      null,
    )
    expect(rows.map((row) => row.marks)).toEqual([
      [],
      [],
      ['revision'],
      ['model'],
      ['tasks'],
      ['revision', 'model', 'tasks'],
    ])
  })

  it('counts one rule when filtered', () => {
    const [row] = trendRows([point(1)], 'ruleFollowed', trendRuleKey(pnpm))
    expect([row.none, row.full]).toEqual([1 / 2, 1])
    expect(trendRows([point(1)], 'taskDone', 'gone rule')[0]).toMatchObject({
      none: null,
      full: null,
    })
  })

  it('lists every rule once', () => {
    const later = point(2, { byRule: [{ ...pnpm, none: NOTHING, full: NOTHING }] })
    expect(trendRules([point(1), later]).map((rule) => rule.key)).toEqual([
      trendRuleKey(commits),
      trendRuleKey(pnpm),
    ])
  })
})
