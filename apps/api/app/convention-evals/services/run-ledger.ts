import type { TrialGrades } from '@coreloom-uml/catalog/evals'
import { addUsage, type CodingTrialUsage, NO_USAGE, type TrialOpinion } from '@coreloom-uml/llm'
import {
  CONVENTION_EVAL_LIMITS,
  EVAL_ESTIMATE_P90_FACTOR,
  type EvalAgent,
  EvalFailureReason,
} from '#app/convention-evals/constants/convention-evals'
import type { EvalPrice } from '#app/convention-evals/constants/eval-prices'
import type ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import ConventionEvalTrial from '#app/convention-evals/models/convention-eval-trial'
import {
  costOf,
  roundUsd,
  totalTokens,
  trialTokens,
} from '#app/convention-evals/services/eval-cost'
import type { SecretFilter } from '#app/convention-evals/services/output-filter'
import { JobStopped } from '#app/queue-jobs/services/job-stop'

/** One trial to run: a task in a condition, its attempt (from 1). */
export type TrialSpec = {
  task: { id: string; rule: { slot: string; rule: string }; instruction: string }
  condition: string
  attempt: number
  /** The assistant's task (`convention_eval_tasks`) this trial grades; none for a fixed task. */
  generatedTaskId?: number
}

/** What a trial ended with, before anything of it is filtered or stored. */
export type TrialOutcome = {
  spec: TrialSpec
  grades: TrialGrades | null
  errorReason: string | null
  usage: CodingTrialUsage | null
  durationMs: number
  /** Every text the trial produced, unfiltered: its output first, then the rest to look in. */
  texts: readonly string[]
  /** What the agent left in its repository, unfiltered; null when not captured (or graded). */
  work?: string | null
  /** The model's opinion of the trial, unfiltered; null with `opinionFailure` when none came. */
  opinion?: TrialOpinion | null
  opinionFailure?: string | null
}

const cutText = (text: string, max: number) => (text.length <= max ? text : text.slice(0, max))

/**
 * The account of one run: what it spent (measured tokens times the dated prices, or tokens alone
 * for a kind with no price), whether the next trial may start under the cap, and the trials as
 * they are stored, each filtered first. A trial whose texts hold a secret is stored with no
 * output and no reason, and the run stops (`leaked`).
 */
export class RunLedger {
  usage: CodingTrialUsage = NO_USAGE
  /** Why the run stops early, once it does: the cap, the time limit, a leak. */
  stopped: EvalFailureReason | null = null
  stored = 0
  /** Trials stored with grades (path I). */
  graded = 0
  /** Trials stored with an output: a transcript the owner can judge. */
  completed = 0
  /** How many trials ended ungraded, by reason. */
  readonly errors = new Map<string, number>()

  /** Why most ungraded trials ended: the run's reason when none was graded. */
  get commonError(): string | null {
    let common: string | null = null
    let most = 0
    for (const [reason, count] of this.errors) {
      if (count > most) {
        common = reason
        most = count
      }
    }
    return common
  }

  constructor(
    readonly run: ConventionEvalRun,
    readonly agent: EvalAgent,
    readonly price: EvalPrice | null,
    readonly filter: SecretFilter,
  ) {}

  get spentUsd(): number | null {
    return this.price ? costOf(this.usage, this.price) : null
  }

  /** Counts tokens as they are measured. */
  addUsage(usage: CodingTrialUsage): void {
    this.usage = addUsage(this.usage, usage)
  }

  /** Whether what was spent already passes the cap. */
  overCap(): boolean {
    const spent = this.spentUsd
    if (spent !== null) return spent > this.run.capUsd
    return totalTokens(this.usage) > CONVENTION_EVAL_LIMITS.maxTokens
  }

  /**
   * Whether starting one more trial, with `running` others still under way, could pass the cap:
   * each counted at the upper estimate of one trial, on top of what was spent (plus `extra`,
   * measured but not counted yet).
   */
  wouldPassCap(running: number, extra: CodingTrialUsage = NO_USAGE): boolean {
    const perTrial = trialTokens(this.agent)
    const ahead = (running + 1) * EVAL_ESTIMATE_P90_FACTOR
    const spent = addUsage(this.usage, extra)
    if (this.price) {
      return costOf(spent, this.price) + costOf(perTrial, this.price) * ahead > this.run.capUsd
    }
    return totalTokens(spent) + totalTokens(perTrial) * ahead > CONVENTION_EVAL_LIMITS.maxTokens
  }

  stop(reason: EvalFailureReason): void {
    this.stopped ??= reason
  }

  /** Stores the trial, filtered; answers false when it leaked (nothing of it was kept). */
  async record(outcome: TrialOutcome): Promise<boolean> {
    if (this.stopped === EvalFailureReason.Leaked) return false
    const reasons = [outcome.grades?.success.reason, outcome.grades?.compliance.reason]
    const opinion = outcome.opinion ?? null
    const leaked = [
      ...outcome.texts,
      ...reasons,
      outcome.work,
      opinion?.reasons,
      ...(opinion?.evidence ?? []),
    ].some((text) => typeof text === 'string' && this.filter.leaks(text))
    const usage = outcome.usage ?? NO_USAGE
    const base = {
      runId: this.run.id,
      taskId: outcome.spec.task.id,
      generatedTaskId: outcome.spec.generatedTaskId ?? null,
      ruleSlot: outcome.spec.task.rule.slot,
      ruleId: outcome.spec.task.rule.rule,
      condition: outcome.spec.condition,
      attempt: outcome.spec.attempt,
      inputTokens: usage.input,
      cachedInputTokens: usage.cachedInput,
      cacheWriteTokens: usage.cacheWrite,
      outputTokens: usage.output,
      costUsd: this.price ? roundUsd(costOf(usage, this.price)) : null,
      durationMs: Math.round(outcome.durationMs),
    }
    if (leaked) {
      // Stopped before anything is awaited: a trial recorded meanwhile stores nothing.
      this.stop(EvalFailureReason.Leaked)
      await ConventionEvalTrial.create({
        ...base,
        successVerdict: null,
        successReason: null,
        complianceVerdict: null,
        complianceReason: null,
        errorReason: EvalFailureReason.Leaked,
        output: null,
        work: null,
        opinion: null,
        opinionFailure: null,
      })
      return false
    }
    const max = CONVENTION_EVAL_LIMITS.reasonMaxChars
    // A trial counts as graded only when it ran to its end: graded after a provider refusal, it
    // measures nothing of the conventions.
    if (outcome.grades && !outcome.errorReason) this.graded++
    else if (outcome.errorReason) {
      this.errors.set(outcome.errorReason, (this.errors.get(outcome.errorReason) ?? 0) + 1)
    }
    const output = cutText(outcome.texts[0] ?? '', CONVENTION_EVAL_LIMITS.outputMaxChars) || null
    if (output !== null) this.completed++
    await ConventionEvalTrial.create({
      ...base,
      successVerdict: outcome.grades?.success.verdict ?? null,
      successReason: outcome.grades ? cutText(outcome.grades.success.reason, max) : null,
      complianceVerdict: outcome.grades?.compliance.verdict ?? null,
      complianceReason: outcome.grades ? cutText(outcome.grades.compliance.reason, max) : null,
      errorReason: outcome.errorReason,
      output,
      work: outcome.work ? cutText(outcome.work, CONVENTION_EVAL_LIMITS.workMaxBytes) : null,
      opinion,
      opinionFailure: outcome.opinionFailure ?? null,
    })
    this.stored++
    return true
  }

  /** Writes the totals on the run. */
  async save(): Promise<void> {
    this.run.inputTokens = this.usage.input
    this.run.cachedInputTokens = this.usage.cachedInput
    this.run.cacheWriteTokens = this.usage.cacheWrite
    this.run.outputTokens = this.usage.output
    const spent = this.spentUsd
    this.run.costUsd = spent === null ? null : roundUsd(spent)
    await this.run.save()
  }
}

/** Why the run's deadline was aborted: the admin stopped its job, or its hard limit was reached. */
export function deadlineReason(deadline: AbortSignal): EvalFailureReason {
  return deadline.reason instanceof JobStopped
    ? EvalFailureReason.Stopped
    : EvalFailureReason.TimeLimit
}
