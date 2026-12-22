import { Condition, type GeneratedTask, isHookFile } from '@coreloom-uml/catalog/evals'
import {
  addUsage,
  type LanguageModel,
  NO_USAGE,
  reviewTrial,
  runCodingTrial,
} from '@coreloom-uml/llm'
import {
  CONVENTION_EVAL_LIMITS,
  EvalFailureReason,
} from '#app/convention-evals/constants/convention-evals'
import { BASE_ENVS, SHELL } from '#app/convention-evals/services/eval-commands'
import {
  deadlineReason,
  type RunLedger,
  type TrialOutcome,
  type TrialSpec,
} from '#app/convention-evals/services/run-ledger'
import { captureWork, openFilesSandbox } from '#app/convention-evals/services/trial-sandbox'

/**
 * A task the assistant designed: `rowId`, its `convention_eval_tasks` row; `ruleText`, the text
 * of the rule it is about, for the model's opinion.
 */
export type HarnessTask = { task: GeneratedTask; rowId: number; ruleText: string }

export type HarnessTrial = TrialSpec & { source: HarnessTask }

export type HarnessContext = {
  model: LanguageModel
  trials: readonly HarnessTrial[]
  /** The configuration's files for `full`, as `workspaceFiles` lays them out. */
  files: Readonly<Record<string, string>>
  /** Its AGENTS.md, given to the model in `full` as a coding agent's instruction file. */
  agentsMd: string | null
  ledger: RunLedger
  /** Aborts at the job's hard limit. */
  deadline: AbortSignal
  concurrency: number
  accountId: number
}

/**
 * Path II: our loop calls the user's model from the worker, one sandbox per trial runs its
 * commands. Each trial's work is captured there and the same model gives its opinion of it, for
 * the owner to judge. At most
 * `concurrency` trials at once; none starts once the run is stopped, or when it could pass the
 * cap. A trial under way is aborted when the measured cost passes the cap or the hard limit is
 * reached.
 */
export async function runHarness(context: HarnessContext): Promise<void> {
  const { ledger } = context
  const stopAll = new AbortController()
  const stop = (reason: EvalFailureReason) => {
    ledger.stop(reason)
    stopAll.abort()
  }
  const onDeadline = () => stop(deadlineReason(context.deadline))
  context.deadline.addEventListener('abort', onDeadline, { once: true })
  if (context.deadline.aborted) onDeadline()

  let next = 0
  let running = 0
  let thrown: unknown = null
  const worker = async () => {
    while (next < context.trials.length && !ledger.stopped) {
      if (ledger.wouldPassCap(running)) {
        stop(EvalFailureReason.CapReached)
        break
      }
      const trial = context.trials[next++] as HarnessTrial
      running++
      try {
        const outcome = await runTrial(context, trial, stopAll.signal, () => {
          if (ledger.overCap()) stop(EvalFailureReason.CapReached)
        })
        if (!(await ledger.record(outcome))) stopAll.abort()
        await ledger.save()
      } catch (error) {
        // One trial that throws (a full disk, the database) stops them all: no sibling starts
        // another, the ones under way are aborted, and the error reaches the job once they end.
        thrown ??= error
        stop(EvalFailureReason.RunnerFailed)
      } finally {
        running--
      }
    }
  }
  try {
    await Promise.allSettled(Array.from({ length: Math.max(context.concurrency, 1) }, worker))
  } finally {
    context.deadline.removeEventListener('abort', onDeadline)
  }
  if (thrown) throw thrown
}

async function runTrial(
  context: HarnessContext,
  trial: HarnessTrial,
  signal: AbortSignal,
  afterUsage: () => void,
): Promise<TrialOutcome> {
  const started = performance.now()
  const failed = (errorReason: string, texts: string[] = []): TrialOutcome => ({
    spec: trial,
    grades: null,
    errorReason,
    usage: null,
    durationMs: performance.now() - started,
    texts,
  })

  // Built in the sandbox from the task's files and, in `full`, the configuration's (its hooks on
  // when it has any).
  const conventions = trial.condition === Condition.Full ? context.files : {}
  const opened = await openFilesSandbox(
    { runId: context.ledger.run.id, accountId: context.accountId },
    { ...trial.source.task.files, ...conventions },
    { hooks: Object.keys(conventions).some(isHookFile) },
  )
  if (!opened) return failed(EvalFailureReason.SandboxUnavailable)
  try {
    const result = await runCodingTrial(
      context.model,
      {
        instruction: trial.task.instruction,
        agentsMd: trial.condition === Condition.Full ? context.agentsMd : null,
        run: (command) => opened.sandbox.run(SHELL, { ...BASE_ENVS, SHELL_COMMAND: command }),
        onUsage: (usage) => {
          context.ledger.addUsage(usage)
          afterUsage()
        },
      },
      { signal },
    )
    const failure =
      result.failure === 'aborted'
        ? (context.ledger.stopped ?? EvalFailureReason.TimeLimit)
        : result.failure
    const work = await captureWork(opened.sandbox, opened.base)
    const reviewed = await opinionOf(context, trial, result.transcript, work, signal)
    afterUsage()
    return {
      spec: trial,
      grades: null,
      errorReason: failure,
      usage: addUsage(result.usage, reviewed.usage),
      durationMs: performance.now() - started,
      texts: [result.transcript],
      work,
      opinion: reviewed.opinion,
      opinionFailure: reviewed.failure,
    }
  } finally {
    await opened.close()
  }
}

/**
 * The model's opinion of a trial, on the transcript as it is stored: none for a trial that left
 * no transcript, and none asked for once the cap is passed. Its usage is counted.
 */
async function opinionOf(
  context: HarnessContext,
  trial: HarnessTrial,
  transcript: string,
  work: string | null,
  signal: AbortSignal,
) {
  const none = (failure: string | null) => ({ opinion: null, usage: NO_USAGE, failure })
  const { source } = trial
  const stored = transcript.slice(0, CONVENTION_EVAL_LIMITS.outputMaxChars)
  if (stored === '') return none(null)
  if (context.ledger.overCap()) return none(EvalFailureReason.CapReached)
  const { task } = source
  const reviewed = await reviewTrial(
    context.model,
    {
      rule: source.ruleText,
      instruction: task.instruction,
      polarity: task.polarity,
      followed: task.followed ?? null,
      broken: task.broken ?? null,
      transcript: stored,
      work,
    },
    { signal },
  )
  context.ledger.addUsage(reviewed.usage)
  return reviewed
}
