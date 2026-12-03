import type {
  EvalAgent,
  EvalPath,
  EvalRefusal,
  EvalRunStatus,
  SkippedTaskReason,
} from '#app/convention-evals/constants/convention-evals'
import type { TaskProof } from '#app/convention-evals/constants/task-proof'
import type { Paginated } from '#app/shared/pagination/paginate'

/** What `GET /agent-configs/:id/evals/plan` answers. */
export type ConventionEvalPlanOutput = {
  path: EvalPath
  agent: EvalAgent
  /** What the result will say it measured. */
  label: string
  rules: { slot: string; rule: string }[]
  tasks: { id: string; slot: string; rule: string; polarity: string }[]
  conditions: string[]
  attempts: number
  trials: number
  /** [p50, p90] in US dollars; null for a kind with no price, capped in tokens. */
  estimate: { lowUsd: number; highUsd: number } | null
  pricesCheckedOn: string
  capUsd: number
  maxTokens: number
  /** Why it cannot run, or null. */
  refusal: EvalRefusal | null
  /** The configuration's kept tasks that can run now: the screen plans and starts with them. */
  keptTaskIds: number[]
}

/** The instance's cap as the admin screen shows it, with the bounds a new one must fit. */
export type ConventionEvalSettingsOutput = { capUsd: number; minCapUsd: number; maxCapUsd: number }

export type ConventionEvalStartOutput = { runId: number }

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
  success: { verdict: string; reason: string } | null
  compliance: { verdict: string; reason: string } | null
  errorReason: string | null
  tokens: ConventionEvalTokensOutput
  costUsd: number | null
  durationMs: number
  /** Filtered for secrets and capped; null when there was none, or when it leaked. */
  output: string | null
}

/** Trials whose grade passed, over those graded pass or fail. */
export type ConventionReportRate = { passed: number; graded: number }

export type ConventionReportCondition = {
  success: ConventionReportRate
  compliance: ConventionReportRate
  /** The reasons of the grades that did not pass, each once, cut: filtered when stored. */
  reasons: string[]
}

export type ConventionReportRates = {
  success: ConventionReportRate
  compliance: ConventionReportRate
}

/** A change of rate (from 0 to 1), or null when a side has nothing graded. */
export type ConventionReportDelta = { success: number | null; compliance: number | null }

export type ConventionReportTask = {
  /** The task's id (its slug for the assistant's). */
  id: string
  source: 'fixed' | 'generated'
  /** The assistant's task row, to run it again; null for a hand-written task. */
  rowId: number | null
  /** As a trial names it; `text` is an own rule's text, while it exists. */
  rule: { slot: string; rule: string; text: string | null }
  instruction: string
  /** The proof the task was kept with; null for a hand-written task. */
  proof: TaskProof | null
  byCondition: { none: ConventionReportCondition; full: ConventionReportCondition }
  /** `full` minus `none`: what the conventions changed. */
  delta: ConventionReportDelta
}

export type ConventionReportOutput = {
  tasks: ConventionReportTask[]
  /** The assistant's tasks the run left out, by slug, and why. */
  skipped: { id: string; state: SkippedTaskReason }[]
  totals: {
    trials: number
    /** Trials that ended with an error instead of grades. */
    errors: number
    none: ConventionReportRates
    full: ConventionReportRates
  }
  /** The newest finished run of the same tasks, and how `full` changed since. */
  previous: { runId: number; delta: ConventionReportDelta } | null
}

export type ConventionEvalRunDetailOutput = {
  run: ConventionEvalRunOutput
  trials: ConventionEvalTrialOutput[]
  report: ConventionReportOutput
}

export type ConventionEvalRunListOutput = Paginated<ConventionEvalRunOutput>
