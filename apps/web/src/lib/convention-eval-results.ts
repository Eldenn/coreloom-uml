// Convention tests, as pure functions: whether a run is still going, the results of its trials
// counted per rule and condition ("held n/k", success and compliance apart, never one verdict),
// and the totals the screen shows. Kept apart from the hooks
// (`convention-evals.ts`) so they run in Node unit tests.
import type { client } from '@/lib/client'

export type EvalRunDetail = Awaited<ReturnType<typeof client.api.agentConfigs.evals.show>>
export type EvalRun = EvalRunDetail['run']
export type EvalTrial = EvalRunDetail['trials'][number]
export type EvalRunStatus = EvalRun['status']
export type EvalTokens = EvalRun['tokens']

/** The assistant's kept tasks a run ran: what "Run again" runs again. */
export const runAgainTaskIds = (report: {
  readonly tasks: readonly { source: string; rowId: number | null }[]
}): number[] =>
  report.tasks.flatMap((task) =>
    task.source === 'generated' && task.rowId !== null ? [task.rowId] : [],
  )

/** The statuses a run is still going in: the screen asks again while it is in one. */
const ACTIVE_STATUSES: readonly EvalRunStatus[] = ['queued', 'running']

export const isRunActive = (status: EvalRunStatus): boolean => ACTIVE_STATUSES.includes(status)

/** Subscriptions are not billed per token: their cost is what a key would have paid. */
const SUBSCRIPTION_KINDS: readonly string[] = ['claude-code', 'openai-codex']

export const isSubscriptionKind = (kind: string): boolean => SUBSCRIPTION_KINDS.includes(kind)

/** The order conditions are shown in: without the conventions, then with them. */
export const EVAL_CONDITIONS = ['none', 'full'] as const

/** One side of a trial's grade, counted over the trials of a rule and condition. */
export interface HeldCount {
  /** Trials whose grade passed. */
  held: number
  /** Trials graded pass or fail: the k of "held n/k". */
  graded: number
  /** Trials the agent did not do the part the grade is about. */
  notApplicable: number
}

export interface ConditionResult {
  condition: string
  /** Trials stored for this task and condition. */
  trials: number
  success: HeldCount
  compliance: HeldCount
  /** Trials that ended with no grade (an error, the cap, a leak). */
  ungraded: number
}

/** One task of a rule: a rule can have several (one where it applies, one where it must not). */
export interface TaskResult {
  taskId: string
  /** One per condition that has trials, `none` then `full`, then any other. */
  conditions: ConditionResult[]
}

export interface RuleResult {
  slot: string
  rule: string
  /** The tasks that grade this rule, in the order their trials ran. */
  tasks: TaskResult[]
}

const emptyCount = (): HeldCount => ({ held: 0, graded: 0, notApplicable: 0 })

function count(target: HeldCount, grade: EvalTrial['success']) {
  if (!grade) return
  if (grade.verdict === 'pass') {
    target.held++
    target.graded++
  } else if (grade.verdict === 'fail') target.graded++
  else target.notApplicable++
}

const conditionRank = (condition: string) => {
  const index = (EVAL_CONDITIONS as readonly string[]).indexOf(condition)
  return index === -1 ? EVAL_CONDITIONS.length : index
}

function conditionOf(conditions: Map<string, ConditionResult>, condition: string) {
  let result = conditions.get(condition)
  if (!result) {
    result = { condition, trials: 0, success: emptyCount(), compliance: emptyCount(), ungraded: 0 }
    conditions.set(condition, result)
  }
  return result
}

/**
 * The trials of a run, counted per rule, task (both in the order they ran) and condition: the k
 * of "held n/k" is then the attempts of one task, never two tasks added together.
 */
export function ruleResults(trials: readonly EvalTrial[]): RuleResult[] {
  const rules = new Map<
    string,
    { slot: string; rule: string; tasks: Map<string, Map<string, ConditionResult>> }
  >()
  for (const trial of trials) {
    const key = `${trial.rule.slot}\u0000${trial.rule.rule}`
    let rule = rules.get(key)
    if (!rule) {
      rule = { ...trial.rule, tasks: new Map() }
      rules.set(key, rule)
    }
    let task = rule.tasks.get(trial.taskId)
    if (!task) {
      task = new Map()
      rule.tasks.set(trial.taskId, task)
    }
    const result = conditionOf(task, trial.condition)
    result.trials++
    if (!trial.success && !trial.compliance) result.ungraded++
    count(result.success, trial.success)
    count(result.compliance, trial.compliance)
  }
  return [...rules.values()].map(({ slot, rule, tasks }) => ({
    slot,
    rule,
    tasks: [...tasks].map(([taskId, conditions]) => ({
      taskId,
      conditions: [...conditions.values()].sort(
        (a, b) => conditionRank(a.condition) - conditionRank(b.condition),
      ),
    })),
  }))
}

/** Every token a run or a trial counted, whatever its price class. */
export const totalTokens = (tokens: EvalTokens): number =>
  tokens.input + tokens.cachedInput + tokens.cacheWrite + tokens.output

/** How long a run took, or has taken so far, in milliseconds; null before it starts. */
export function runDurationMs(
  run: Pick<EvalRun, 'startedAt' | 'endedAt'>,
  now: number,
): number | null {
  if (!run.startedAt) return null
  const start = Date.parse(run.startedAt)
  const end = run.endedAt ? Date.parse(run.endedAt) : now
  if (Number.isNaN(start) || Number.isNaN(end)) return null
  return Math.max(0, end - start)
}

/** A duration as whole minutes and the seconds left, for `Intl` to write. */
export function durationParts(ms: number): { minutes: number; seconds: number } {
  const total = Math.round(ms / 1000)
  return { minutes: Math.floor(total / 60), seconds: total % 60 }
}

/**
 * The run to show when the owner has not picked one: the newest of the list still going, so a
 * run started before a reload comes back on its own.
 */
export function activeRunId(runs: readonly Pick<EvalRun, 'id' | 'status'>[]): number | null {
  return runs.find((run) => isRunActive(run.status))?.id ?? null
}

/** One side of a condition as its cell shows it: "—" stands for no attempt graded (k = 0). */
export interface HeldCell {
  /** Null when no attempt was graded pass or fail. */
  ratio: { held: number; graded: number } | null
  notApplicable: number
  /** Attempts of the condition this side has no grade for (an error, the cap, a leak). */
  ungraded: number
}

export function heldCell(count: HeldCount, trials: number): HeldCell {
  return {
    ratio: count.graded > 0 ? { held: count.held, graded: count.graded } : null,
    notApplicable: count.notApplicable,
    ungraded: Math.max(0, trials - count.graded - count.notApplicable),
  }
}

/** The failure reasons the screen has words for; any other reads as a generic failure. */
export const EVAL_FAILURE_REASONS = [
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
] as const
export type EvalFailureReason = (typeof EVAL_FAILURE_REASONS)[number]

export const knownFailureReason = (reason: string | null): EvalFailureReason | null =>
  reason && (EVAL_FAILURE_REASONS as readonly string[]).includes(reason)
    ? (reason as EvalFailureReason)
    : null
