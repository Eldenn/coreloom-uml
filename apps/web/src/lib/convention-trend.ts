// The trend of a configuration's convention tests (`GET …/evals/trend`) as the chart draws it:
// one row per run, a line without the conventions and one with them, and where the
// configuration's revision, the model or the set of tasks changed from the run before, so a
// change of figures is never read as progress when what was measured changed. Pure, for Node
// unit tests.
import type { client } from '@/lib/client'

export type ConventionTrendPoint = Awaited<
  ReturnType<typeof client.api.agentConfigs.evals.trend>
>['points'][number]
type VerdictCounts = ConventionTrendPoint['byRule'][number]['none']

export type TrendView = 'ruleFollowed' | 'taskDone' | 'cost'
export type TrendMark = 'revision' | 'model' | 'tasks'
export interface TrendRow {
  runId: number
  date: string
  none: number | null
  full: number | null
  marks: TrendMark[]
  /** Trials of the run still to judge: the point counts only the tasks already judged. */
  waiting: number
}

/** A rule of the filter, as one string: its slot and its id. */
export const trendRuleKey = (rule: { slot: string; rule: string }) => `${rule.slot} ${rule.rule}`

/** Every rule the points count, once each, in the order they first appear. */
export function trendRules(points: readonly ConventionTrendPoint[]) {
  const rules = new Map<string, { slot: string; rule: string }>()
  for (const point of points)
    for (const { slot, rule } of point.byRule)
      rules.set(trendRuleKey({ slot, rule }), { slot, rule })
  return [...rules.entries()].map(([key, rule]) => ({ key, ...rule }))
}

const ZERO: VerdictCounts = { ruleJudged: 0, ruleFollowed: 0, taskJudged: 0, taskDone: 0 }

const add = (a: VerdictCounts, b: VerdictCounts): VerdictCounts => ({
  ruleJudged: a.ruleJudged + b.ruleJudged,
  ruleFollowed: a.ruleFollowed + b.ruleFollowed,
  taskJudged: a.taskJudged + b.taskJudged,
  taskDone: a.taskDone + b.taskDone,
})

/** A rate from 0 to 1, or null when nothing was judged. */
function rate(counts: VerdictCounts, view: 'ruleFollowed' | 'taskDone') {
  const [hits, judged] =
    view === 'ruleFollowed'
      ? [counts.ruleFollowed, counts.ruleJudged]
      : [counts.taskDone, counts.taskJudged]
  return judged === 0 ? null : hits / judged
}

function marksOf(point: ConventionTrendPoint, before: ConventionTrendPoint | undefined) {
  if (!before) return []
  const marks: TrendMark[] = []
  if (point.configRevision !== before.configRevision) marks.push('revision')
  if (point.providerKind !== before.providerKind || point.model !== before.model)
    marks.push('model')
  if (point.taskSet !== before.taskSet) marks.push('tasks')
  return marks
}

/**
 * One row per point, oldest first: the rates of the rules counted (all of them, or the one of
 * `rule`, a `trendRuleKey`) in each condition, or the run's cost in `full` for `cost`.
 */
export function trendRows(
  points: readonly ConventionTrendPoint[],
  view: TrendView,
  rule: string | null,
): TrendRow[] {
  return points.map((point, index) => {
    const marks = marksOf(point, points[index - 1])
    const base = { runId: point.runId, date: point.endedAt, marks, waiting: point.waiting }
    if (view === 'cost') return { ...base, none: null, full: point.costUsd }
    const counted = point.byRule.filter((item) => rule === null || trendRuleKey(item) === rule)
    const none = counted.reduce((sum, item) => add(sum, item.none), ZERO)
    const full = counted.reduce((sum, item) => add(sum, item.full), ZERO)
    return { ...base, none: rate(none, view), full: rate(full, view) }
  })
}
