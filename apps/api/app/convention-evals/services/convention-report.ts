import db from '@adonisjs/lucid/services/db'
import {
  Condition,
  EVAL_TASKS,
  OWN_RULE_SLOT,
  taskFingerprint,
  trialRule,
} from '@coreloom-uml/catalog/evals'
import AgentConfigRule from '#app/agent-configs/models/agent-config-rule'
import { ENDED_STATUSES, EvalRunStatus } from '#app/convention-evals/constants/convention-evals'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import ConventionEvalTask from '#app/convention-evals/models/convention-eval-task'
import ConventionEvalTrial from '#app/convention-evals/models/convention-eval-trial'
import {
  canTakeVerdict,
  verdictCounts,
  verdictDelta,
} from '#app/convention-evals/services/trial-verdict'
import type {
  ConventionReportCondition,
  ConventionReportOutput,
  ConventionReportTask,
} from '#app/convention-evals/validators/convention-evals-output'

export const CONVENTION_REPORT_LIMITS = {
  /** Older finished runs looked at for one of the same tasks. */
  previousScanned: 20,
} as const

type Trial = Pick<
  ConventionEvalTrial,
  | 'id'
  | 'taskId'
  | 'generatedTaskId'
  | 'ruleSlot'
  | 'ruleId'
  | 'condition'
  | 'errorReason'
  | 'output'
  | 'opinion'
  | 'ownerVerdict'
>

/**
 * The columns a count of verdicts reads. `output` comes back as '' when the trial stored one and
 * null otherwise, so `canTakeVerdict` still answers and no transcript is loaded.
 */
export const countedColumns = () => [
  'id',
  'run_id',
  'task_id',
  'generated_task_id',
  'rule_slot',
  'rule_id',
  'condition',
  'owner_verdict',
  db.raw("case when output is null then null else '' end as output"),
]

/** A hand-written task by its id, the assistant's by its row: a slug may be reused. */
export const keyOf = (trial: Pick<Trial, 'taskId' | 'generatedTaskId'>) =>
  trial.generatedTaskId === null ? `fixed:${trial.taskId}` : `row:${String(trial.generatedTaskId)}`

/** Trials that can take a verdict and have none. */
export const waitingOf = (trials: readonly Trial[]) =>
  trials.filter((trial) => canTakeVerdict(trial) && trial.ownerVerdict === null).length

/**
 * What identifies a trial's task across runs: its id, with the kept task's fingerprint while its
 * row still reads (a task rewritten under the same id is another task).
 */
export function taskIdentity(
  trial: Pick<Trial, 'taskId' | 'generatedTaskId'>,
  rows: ReadonlyMap<number, ConventionEvalTask>,
): string {
  const row = trial.generatedTaskId === null ? undefined : rows.get(trial.generatedTaskId)
  return row?.task ? `${trial.taskId}:${taskFingerprint(row.task)}` : trial.taskId
}

/** The kept tasks the trials name, by id. */
export async function taskRows(trials: readonly Pick<Trial, 'generatedTaskId'>[]) {
  const ids = [
    ...new Set(trials.flatMap((trial) => (trial.generatedTaskId ? [trial.generatedTaskId] : []))),
  ]
  if (ids.length === 0) return new Map<number, ConventionEvalTask>()
  return new Map((await ConventionEvalTask.query().whereIn('id', ids)).map((row) => [row.id, row]))
}

const conditionOf = (trials: readonly Trial[], condition: Condition): ConventionReportCondition => {
  const mine = trials.filter((trial) => trial.condition === condition)
  const verdicts = mine.map((trial) => trial.ownerVerdict)
  return {
    counts: verdictCounts(verdicts),
    waiting: waitingOf(mine),
    unusable: verdicts.filter((verdict) => verdict !== null && 'unusable' in verdict).length,
    notApplicable: verdicts.filter(
      (verdict) =>
        verdict !== null && 'ruleFollowed' in verdict && verdict.ruleFollowed === 'not_applicable',
    ).length,
    trials: mine.map((trial) => ({
      trialId: trial.id,
      verdict: trial.ownerVerdict,
      opinion: trial.opinion,
    })),
  }
}

const fullCounts = (trials: readonly Trial[]) =>
  verdictCounts(
    trials.filter((trial) => trial.condition === Condition.Full).map((t) => t.ownerVerdict),
  )

const sameSet = (a: readonly string[], b: readonly string[]) =>
  [...new Set(a)].sort().join('\n') === [...new Set(b)].sort().join('\n')

/**
 * The newest `done`, fully judged run of the same configuration, before `run`, that ran exactly
 * these tasks with the same provider and model, and how its `full` verdicts changed since.
 * Compared only once `run` itself is `done` and fully judged.
 */
async function previousOf(
  run: ConventionEvalRun,
  trials: readonly Trial[],
  fullyJudged: boolean,
): Promise<ConventionReportOutput['previous']> {
  if (trials.length === 0 || run.status !== EvalRunStatus.Done || !fullyJudged) return null
  const runs = await ConventionEvalRun.query()
    .where('agentConfigId', run.agentConfigId)
    .where('providerKind', run.providerKind)
    .where('model', run.model)
    .where('status', EvalRunStatus.Done)
    .where('id', '<', run.id)
    .orderBy('id', 'desc')
    .limit(CONVENTION_REPORT_LIMITS.previousScanned)
    .select('id')
  if (runs.length === 0) return null
  const older = await ConventionEvalTrial.query()
    .whereIn(
      'runId',
      runs.map((item) => item.id),
    )
    .select(countedColumns())
  const rows = await taskRows([...older, ...trials])
  const identities = trials.map((trial) => taskIdentity(trial, rows))
  for (const { id } of runs) {
    const mine = older.filter((trial) => trial.runId === id)
    if (
      !sameSet(
        mine.map((trial) => taskIdentity(trial, rows)),
        identities,
      )
    )
      continue
    if (waitingOf(mine) > 0 || !mine.some(canTakeVerdict)) continue
    return { runId: id, delta: verdictDelta(fullCounts(mine), fullCounts(trials)) }
  }
  return null
}

/**
 * The report of a run, from its stored rows and the owner's verdicts only: per task (in the order
 * its trials ran, then the assistant's tasks it has no trial of yet) the rule, the instruction,
 * per condition the counts of verdicts, the trials with their verdict and opinion, and what the
 * conventions changed; the tasks left out; the totals; and the change from the newest fully
 * judged run of the same tasks. The opinion is carried for display and never counted; no output
 * of a trial is read.
 */
export async function conventionReport(run: ConventionEvalRun): Promise<ConventionReportOutput> {
  const trials = await ConventionEvalTrial.query().where('runId', run.id).orderBy('id')
  const rows = await run.related('tasks').query().orderBy('id')
  const byRow = new Map(rows.map((row) => [row.id, row]))
  const skipped = run.skippedTasks ?? []
  const skippedIds = new Set(skipped.map((task) => task.taskId))

  const groups = new Map<string, Trial[]>()
  for (const trial of trials) {
    const group = groups.get(keyOf(trial))
    if (group) group.push(trial)
    else groups.set(keyOf(trial), [trial])
  }
  for (const row of rows) {
    const key = `row:${String(row.id)}`
    if (!skippedIds.has(row.id) && !groups.has(key)) groups.set(key, [])
  }

  const ownIds = [...groups.entries()].flatMap(([key, group]) => {
    const row = key.startsWith('row:') ? byRow.get(Number(key.slice(4))) : undefined
    const rule = group[0]?.ruleSlot === OWN_RULE_SLOT ? group[0].ruleId : row?.agentConfigRuleId
    return rule === null || rule === undefined ? [] : [Number(rule)]
  })
  const ownTexts = new Map(
    (
      await AgentConfigRule.query()
        .where('agentConfigId', run.agentConfigId)
        .whereIn('id', ownIds.filter(Number.isInteger))
    ).map((rule) => [String(rule.id), rule.text]),
  )

  const tasks = [...groups.entries()].map(([key, group]): ConventionReportTask => {
    const row = key.startsWith('row:') ? byRow.get(Number(key.slice(4))) : undefined
    const fixed = key.startsWith('fixed:')
      ? EVAL_TASKS.find((task) => task.id === key.slice('fixed:'.length))
      : undefined
    const named = group[0]
      ? { slot: group[0].ruleSlot, rule: group[0].ruleId }
      : row?.task
        ? trialRule(row.task.rule)
        : { slot: row?.ruleSlot ?? OWN_RULE_SLOT, rule: row?.ruleId ?? '' }
    const none = conditionOf(group, Condition.None)
    const full = conditionOf(group, Condition.Full)
    return {
      id: group[0]?.taskId ?? row?.slug ?? key,
      source: key.startsWith('fixed:') ? 'fixed' : 'generated',
      rowId: row?.id ?? (key.startsWith('row:') ? Number(key.slice(4)) : null),
      rule: {
        ...named,
        text: named.slot === OWN_RULE_SLOT ? (ownTexts.get(named.rule) ?? null) : null,
      },
      instruction: fixed?.instruction ?? row?.task?.instruction ?? '',
      followed: row?.task?.followed ?? null,
      broken: row?.task?.broken ?? null,
      byCondition: { none, full },
      delta: verdictDelta(none.counts, full.counts),
    }
  })

  const waiting = waitingOf(trials)
  const fullyJudged =
    ENDED_STATUSES.includes(run.status) && waiting === 0 && trials.some(canTakeVerdict)
  return {
    tasks,
    skipped: skipped.map((task) => ({ id: task.slug, state: task.reason })),
    totals: {
      trials: trials.length,
      errors: trials.filter((trial) => trial.errorReason !== null).length,
      waiting,
      none: verdictCounts(
        trials.filter((trial) => trial.condition === Condition.None).map((t) => t.ownerVerdict),
      ),
      full: fullCounts(trials),
    },
    fullyJudged,
    previous: await previousOf(run, trials, fullyJudged),
  }
}
