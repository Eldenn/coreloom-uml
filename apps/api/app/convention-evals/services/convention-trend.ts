import { createHash } from 'node:crypto'
import { EvalPath, EvalRunStatus } from '#app/convention-evals/constants/convention-evals'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import ConventionEvalTrial from '#app/convention-evals/models/convention-eval-trial'
import {
  countedColumns,
  keyOf,
  taskIdentity,
  taskRows,
  waitingOf,
} from '#app/convention-evals/services/convention-report'
import { canTakeVerdict, verdictCounts } from '#app/convention-evals/services/trial-verdict'
import type {
  ConventionTrendOutput,
  ConventionTrendPoint,
} from '#app/convention-evals/validators/convention-evals-output'

/** The newest runs the trend reads. */
export const CONVENTION_TREND_RUNS = 50

/**
 * The trend of a configuration's convention tests, computed on each read from the owner's
 * verdicts: one point per `done` run of the harness (oldest first) that has at least one task
 * whose every trial that can take a verdict has one, with at least one such trial in each
 * condition. Only such tasks count, in both conditions,
 * so both lines cover the same tasks. The opinion is never read.
 */
export async function conventionTrend(agentConfigId: number): Promise<ConventionTrendOutput> {
  const runs = (
    await ConventionEvalRun.query()
      .where('agentConfigId', agentConfigId)
      .where('status', EvalRunStatus.Done)
      .where('path', EvalPath.Harness)
      .orderBy('id', 'desc')
      .limit(CONVENTION_TREND_RUNS)
  ).reverse()
  if (runs.length === 0) return { points: [] }
  const trials = await ConventionEvalTrial.query()
    .whereIn(
      'runId',
      runs.map((run) => run.id),
    )
    .select(countedColumns())
    .orderBy('id')
  const rows = await taskRows(trials)

  const points = runs.flatMap((run): ConventionTrendPoint[] => {
    const mine = trials.filter((trial) => trial.runId === run.id)
    const tasks = new Map<string, ConventionEvalTrial[]>()
    for (const trial of mine) {
      const group = tasks.get(keyOf(trial))
      if (group) group.push(trial)
      else tasks.set(keyOf(trial), [trial])
    }
    const judged = [...tasks.values()].filter((group) => {
      const judgeable = group.filter(canTakeVerdict)
      return (
        ['none', 'full'].every((condition) =>
          judgeable.some((trial) => trial.condition === condition),
        ) && judgeable.every((trial) => trial.ownerVerdict !== null)
      )
    })
    if (judged.length === 0) return []

    const byRule = new Map<string, ConventionEvalTrial[]>()
    for (const trial of judged.flat()) {
      const key = JSON.stringify([trial.ruleSlot, trial.ruleId])
      const group = byRule.get(key)
      if (group) group.push(trial)
      else byRule.set(key, [trial])
    }
    const counts = (group: ConventionEvalTrial[], condition: string) =>
      verdictCounts(
        group.filter((trial) => trial.condition === condition).map((trial) => trial.ownerVerdict),
      )
    return [
      {
        runId: run.id,
        endedAt: (run.endedAt ?? run.createdAt).toISO() ?? '',
        configRevision: run.configRevision,
        providerKind: run.providerKind,
        model: run.model,
        taskSet: createHash('sha256')
          .update(
            [...tasks.values()]
              .map(([first]) => (first ? taskIdentity(first, rows) : ''))
              .sort()
              .join('\n'),
          )
          .digest('hex'),
        costUsd: run.costUsd,
        waiting: waitingOf(mine),
        byRule: [...byRule.values()].map((group) => ({
          slot: group[0]?.ruleSlot ?? '',
          rule: group[0]?.ruleId ?? '',
          none: counts(group, 'none'),
          full: counts(group, 'full'),
        })),
      },
    ]
  })
  return { points }
}
