import type { TrialOpinion } from '@coreloom-uml/llm'
import type {
  EvalAgent,
  EvalPath,
  EvalRunStatus,
  SkippedTaskReason,
} from '#app/convention-evals/constants/convention-evals'
import type { TaskState } from '#app/convention-evals/services/task-store'
import type { OwnerVerdict, VerdictCounts } from '#app/convention-evals/services/trial-verdict'
import type { Paginated } from '#app/shared/pagination/paginate'

/** The instance's cap as the admin screen shows it, with the bounds a new one must fit. */
export type ConventionEvalSettingsOutput = { capUsd: number; minCapUsd: number; maxCapUsd: number }

export type ConventionEvalTokensOutput = {
  input: number
  cachedInput: number
  cacheWrite: number
  output: number
}

export type ConventionEvalRunOutput = {
  id: number
  agentConfigId: number
  path: EvalPath
  agent: EvalAgent
  label: string
  providerKind: string
  model: string
  status: EvalRunStatus
  failureReason: string | null
  capUsd: number
  estimate: { lowUsd: number; highUsd: number } | null
  pricesCheckedOn: string
  costUsd: number | null
  tokens: ConventionEvalTokensOutput
  trialCount: number
  /** Trials that can take a verdict and have none. */
  waiting: number
  configRevision: number
  catalogVersion: string
  startedAt: string | null
  endedAt: string | null
  createdAt: string
}

export type ConventionEvalTrialOutput = {
  id: number
  taskId: string
  rule: { slot: string; rule: string }
  condition: string
  attempt: number
  /** The graders' verdicts of a run made before the owner judged trials; null since. */
  success: { verdict: string; reason: string } | null
  compliance: { verdict: string; reason: string } | null
  errorReason: string | null
  tokens: ConventionEvalTokensOutput
  costUsd: number | null
  durationMs: number
  /** Filtered for secrets and capped; null when there was none, or when it leaked. */
  output: string | null
  /** What the agent left in its repository, filtered; null when not captured. */
  work: string | null
  /** The model's opinion: an aid to the owner, never a result. */
  opinion: TrialOpinion | null
  opinionFailure: string | null
  /** The owner's verdict, the result; null while it waits. */
  ownerVerdict: OwnerVerdict | null
}

export type ConventionReportTrial = {
  trialId: number
  verdict: OwnerVerdict | null
  /** Shown beside the verdict; never counted. */
  opinion: TrialOpinion | null
}

export type ConventionReportCondition = {
  counts: VerdictCounts
  /** Trials that can take a verdict and have none. */
  waiting: number
  unusable: number
  notApplicable: number
  trials: ConventionReportTrial[]
}

/** A change of rate (from 0 to 1), or null when a side has nothing judged. */
export type ConventionReportDelta = { ruleFollowed: number | null; taskDone: number | null }

export type ConventionReportTask = {
  /** The task's id (its slug for the assistant's). */
  id: string
  source: 'fixed' | 'generated'
  /** The assistant's task row, to run it again; null for a hand-written task. */
  rowId: number | null
  /** As a trial names it; `text` is an own rule's text, while it exists. */
  rule: { slot: string; rule: string; text: string | null }
  instruction: string
  /** What following the rule and breaking it look like in this task (the assistant's tasks). */
  followed: string | null
  broken: string | null
  byCondition: { none: ConventionReportCondition; full: ConventionReportCondition }
  /** `full` minus `none`: what the conventions changed, by the owner's verdicts. */
  delta: ConventionReportDelta
}

export type ConventionReportOutput = {
  tasks: ConventionReportTask[]
  /** The assistant's tasks the run left out, by slug, and why. */
  skipped: { id: string; state: SkippedTaskReason }[]
  totals: {
    trials: number
    /** Trials that ended with an error. */
    errors: number
    /** Trials that can take a verdict and have none. */
    waiting: number
    none: VerdictCounts
    full: VerdictCounts
  }
  /** The run has ended and every trial that can take a verdict has one. */
  fullyJudged: boolean
  /** The newest fully judged `done` run of the same tasks, and how `full` changed since. */
  previous: { runId: number; delta: ConventionReportDelta } | null
}

export type ConventionEvalRunDetailOutput = {
  run: ConventionEvalRunOutput
  trials: ConventionEvalTrialOutput[]
  report: ConventionReportOutput
}

export type ConventionEvalRunListOutput = Paginated<ConventionEvalRunOutput>

export type ConventionTrendPoint = {
  runId: number
  endedAt: string
  configRevision: number
  providerKind: string
  model: string
  /** A fingerprint of the tasks counted in `byRule`: it changes when the set of them does. */
  taskSet: string
  costUsd: number | null
  /** Trials of the run that can take a verdict and have none. */
  waiting: number
  /** Counted over the tasks whose every trial that can take a verdict has one. */
  byRule: { slot: string; rule: string; none: VerdictCounts; full: VerdictCounts }[]
}

export type ConventionTrendOutput = { points: ConventionTrendPoint[] }

/** A kept task of the configuration as the Tests tab lists it: never a file of it. */
export type ConventionKeptTaskOutput = {
  id: number
  slug: string
  /** As a trial names it; `text` is an own rule's text, null when it no longer exists. */
  rule: { slot: string; rule: string; text: string | null }
  instruction: string
  followed: string | null
  broken: string | null
  state: TaskState
}

export type ConventionKeptTaskListOutput = Paginated<ConventionKeptTaskOutput>
