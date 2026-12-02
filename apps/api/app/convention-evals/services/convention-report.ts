import {
  EVAL_TASKS,
  OWN_RULE_SLOT,
  taskFingerprint,
  trialRule,
  Verdict,
} from '@coreloom-uml/catalog/evals'
import AgentConfigRule from '#app/agent-configs/models/agent-config-rule'
import { EvalRunStatus } from '#app/convention-evals/constants/convention-evals'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import ConventionEvalTask from '#app/convention-evals/models/convention-eval-task'
import ConventionEvalTrial from '#app/convention-evals/models/convention-eval-trial'
import type {
  ConventionReportCondition,
  ConventionReportDelta,
  ConventionReportOutput,
  ConventionReportRate,
  ConventionReportRates,
  ConventionReportTask,
} from '#app/convention-evals/validators/convention-evals-output'

export const CONVENTION_REPORT_LIMITS = {
  /** Reasons kept per task and condition. */
  reasons: 5,
  /** Characters kept of each reason. */
  reasonLength: 300,
  /** Older finished runs looked at for one of the same tasks. */
  previousScanned: 20,
} as const

type Trial = Pick<
  ConventionEvalTrial,
  | 'taskId'
  | 'generatedTaskId'
  | 'ruleSlot'
  | 'ruleId'
  | 'condition'
  | 'successVerdict'
  | 'successReason'
  | 'complianceVerdict'
  | 'complianceReason'
  | 'errorReason'
>

/** A hand-written task by its id, the assistant's by its row: a slug may be reused. */
const keyOf = (trial: Pick<Trial, 'taskId' | 'generatedTaskId'>) =>
  trial.generatedTaskId === null ? `fixed:${trial.taskId}` : `row:${String(trial.generatedTaskId)}`

function rate(verdicts: readonly (string | null)[]): ConventionReportRate {
  const graded = verdicts.filter((verdict) => verdict === Verdict.Pass || verdict === Verdict.Fail)
  return {
    passed: graded.filter((verdict) => verdict === Verdict.Pass).length,
    graded: graded.length,
  }
}

const rates = (trials: readonly Trial[]): ConventionReportRates => ({
  success: rate(trials.map((trial) => trial.successVerdict)),
  compliance: rate(trials.map((trial) => trial.complianceVerdict)),
})

const share = ({ passed, graded }: ConventionReportRate) => (graded === 0 ? null : passed / graded)

function change(from: ConventionReportRate, to: ConventionReportRate): number | null {
  const [before, after] = [share(from), share(to)]
  return before === null || after === null ? null : after - before
}

const delta = (from: ConventionReportRates, to: ConventionReportRates): ConventionReportDelta => ({
  success: change(from.success, to.success),
  compliance: change(from.compliance, to.compliance),
})

/** The reasons of the grades that did not pass, each once, cut, at most `reasons` of them. */
function reasons(trials: readonly Trial[]): string[] {
  const all = trials.flatMap((trial) => [
    ...(trial.successVerdict && trial.successVerdict !== Verdict.Pass ? [trial.successReason] : []),
    ...(trial.complianceVerdict && trial.complianceVerdict !== Verdict.Pass
      ? [trial.complianceReason]
      : []),
  ])
  const cut = all
    .filter((reason): reason is string => typeof reason === 'string' && reason.trim() !== '')
    .map((reason) => reason.slice(0, CONVENTION_REPORT_LIMITS.reasonLength))
  return [...new Set(cut)].slice(0, CONVENTION_REPORT_LIMITS.reasons)
}

const conditionOf = (trials: readonly Trial[], condition: string): ConventionReportCondition => {
  const mine = trials.filter((trial) => trial.condition === condition)
  return { ...rates(mine), reasons: reasons(mine) }
}

/** What identifies a run's tasks: a hand-written one by its id, the assistant's by its content. */
function fingerprintOf(key: string, rows: ReadonlyMap<number, ConventionEvalTask>): string {
  if (key.startsWith('fixed:')) return key
  const row = rows.get(Number(key.slice('row:'.length)))
  return row?.task ? `task:${taskFingerprint(row.task)}` : key
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n')

const totalsOf = (trials: readonly Trial[]) => ({
  none: rates(trials.filter((trial) => trial.condition === 'none')),
  full: rates(trials.filter((trial) => trial.condition === 'full')),
})

/**
 * The newest finished run of the same configuration, before `run`, that ran exactly these tasks
 * with the same provider and model, and how its `full` rates changed since.
 */
async function previousOf(
  run: ConventionEvalRun,
  fingerprints: readonly string[],
  full: ConventionReportRates,
): Promise<ConventionReportOutput['previous']> {
  // Asked again every few seconds while it runs: compared once it has ended.
  const active: string[] = [EvalRunStatus.Queued, EvalRunStatus.Running]
  if (fingerprints.length === 0 || active.includes(run.status)) return null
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
  const trials = await ConventionEvalTrial.query().whereIn(
    'runId',
    runs.map((item) => item.id),
  )
  const rowIds = [
    ...new Set(trials.flatMap((trial) => (trial.generatedTaskId ? [trial.generatedTaskId] : []))),
  ]
  const rows = new Map(
    (await ConventionEvalTask.query().whereIn('id', rowIds)).map((row) => [row.id, row]),
  )
  for (const { id } of runs) {
    const mine = trials.filter((trial) => trial.runId === id)
    const keys = [...new Set(mine.map(keyOf))].map((key) => fingerprintOf(key, rows))
    if (sameSet(keys, fingerprints)) {
      return { runId: id, delta: delta(totalsOf(mine).full, full) }
    }
  }
  return null
}

/**
 * The report of a run, from its stored rows only: per task (in the order its trials ran, then the
 * assistant's tasks it has no trial of yet) the rule, the instruction, the proof, the rates per
 * condition and what the conventions changed; the tasks left out; the totals; and the change
 * from the newest finished run of the same tasks. Reasons were filtered before they were stored;
 * no output of a trial is read.
 */
export async function conventionReport(run: ConventionEvalRun): Promise<ConventionReportOutput> {
  const trials = await ConventionEvalTrial.query().where('runId', run.id).orderBy('id')
  const rows = await run.related('tasks').query().orderBy('id')
  const byRow = new Map(rows.map((row) => [row.id, row]))
  const skipped = run.skippedTasks ?? []
  const skippedIds = new Set(skipped.map((task) => task.taskId))

  const groups = new Map<string, Trial[]>()
  for (const trial of trials) groups.set(keyOf(trial), [...(groups.get(keyOf(trial)) ?? []), trial])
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
    const none = conditionOf(group, 'none')
    const full = conditionOf(group, 'full')
    return {
      id: group[0]?.taskId ?? row?.slug ?? key,
      source: key.startsWith('fixed:') ? 'fixed' : 'generated',
      rowId: row?.id ?? (key.startsWith('row:') ? Number(key.slice(4)) : null),
      rule: {
        ...named,
        text: named.slot === OWN_RULE_SLOT ? (ownTexts.get(named.rule) ?? null) : null,
      },
      instruction: fixed?.instruction ?? row?.task?.instruction ?? '',
      proof: row?.proof ?? null,
      byCondition: { none, full },
      delta: delta(none, full),
    }
  })

  const totals = totalsOf(trials)
  const fingerprints = [...groups.keys()].map((key) => fingerprintOf(key, byRow))
  return {
    tasks,
    skipped: skipped.map((task) => ({ id: task.slug, state: task.reason })),
    totals: {
      trials: trials.length,
      errors: trials.filter((trial) => trial.errorReason !== null).length,
      ...totals,
    },
    previous: await previousOf(run, fingerprints, totals.full),
  }
}
