import {
  type GeneratedTask,
  type Grade,
  type TrialGrades,
  Verdict,
} from '@coreloom-uml/catalog/evals'
import {
  CONVENTION_EVAL_LIMITS,
  PROOF_LIMITS,
} from '#app/convention-evals/constants/convention-evals'
import { ProofProblem, type TaskProof } from '#app/convention-evals/constants/task-proof'
import { BASE_ENVS, SOLVE, STOP_AGENT } from '#app/convention-evals/services/eval-commands'
import { SecretFilter } from '#app/convention-evals/services/output-filter'
import {
  openFilesSandbox,
  packScripts,
  runScriptGraders,
} from '#app/convention-evals/services/trial-sandbox'

/** One sandbox's answer: both verdicts, or why there are none. */
type Graded = TrialGrades | typeof ProofProblem.Unavailable | typeof ProofProblem.GradingFailed

/**
 * One fresh sandbox of the task's files: the solution runs as the user (none for the untouched
 * workspace), whatever it left is stopped, then both graders run as root. Its `close` goes to
 * `kills` as soon as it opens, so the deadline can kill it mid-run; killed in a `finally` too.
 */
async function gradeSolution(
  task: GeneratedTask,
  accountId: number,
  scripts: Buffer,
  solution: string | null,
  deadline: AbortSignal,
  kills: (() => Promise<void>)[],
): Promise<Graded> {
  // A proof belongs to no run: the sweep finds its sandbox by purpose, not by run.
  const opened = await openFilesSandbox({ runId: 0, accountId }, task.files)
  if (!opened) return ProofProblem.Unavailable
  const { sandbox, base } = opened
  let closing: Promise<void> | null = null
  const close = () => {
    closing ??= opened.close()
    return closing
  }
  kills.push(close)
  try {
    if (deadline.aborted) return ProofProblem.Unavailable
    if (solution !== null) {
      // The solution's own exit code says nothing: the graders judge what it left.
      await sandbox.run(
        SOLVE,
        { ...BASE_ENVS, SOLUTION_SCRIPT: solution },
        { timeoutMs: (CONVENTION_EVAL_LIMITS.shellSeconds + 15) * 1000 },
      )
      const stopped = await sandbox.run(
        STOP_AGENT,
        {},
        { user: 'root', timeoutMs: CONVENTION_EVAL_LIMITS.sandboxAdminMs },
      )
      if (stopped.exitCode !== 0) return ProofProblem.Unavailable
    }
    const graded = await runScriptGraders(sandbox, scripts, base)
    if (graded === 'unavailable') return ProofProblem.Unavailable
    return graded ?? ProofProblem.GradingFailed
  } finally {
    await close()
  }
}

const grades = (graded: Graded): TrialGrades | null => (typeof graded === 'string' ? null : graded)

const is = (grade: Grade | undefined, verdict: Verdict) => grade?.verdict === verdict

const failed = (problem: ProofProblem): TaskProof => ({
  holds: false,
  untouched: null,
  reference: null,
  violation: null,
  problem,
})

/**
 * Proves a generated task in three sandboxes of its files, run at once so the proof takes about
 * one sandbox's time: the untouched workspace, the reference solution, the violation. Past
 * `PROOF_LIMITS.totalMs` (or when `signal` aborts), every sandbox opened is killed at once and the
 * proof answers `time_limit`. A sandbox still being set up then is killed when its setup answers.
 */
export async function proveTask(
  task: GeneratedTask,
  accountId: number,
  options: { signal?: AbortSignal } = {},
): Promise<TaskProof> {
  const timeout = AbortSignal.timeout(PROOF_LIMITS.totalMs)
  const deadline = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout
  const scripts = await packScripts(task)
  const kills: (() => Promise<void>)[] = []
  const work = Promise.all(
    [null, task.reference, task.violation].map((solution) =>
      gradeSolution(task, accountId, scripts, solution, deadline, kills).catch(
        (): Graded => ProofProblem.Unavailable,
      ),
    ),
  )
  let onAbort = () => {}
  const expired = new Promise<null>((resolve) => {
    onAbort = () => resolve(null)
    if (deadline.aborted) onAbort()
    else deadline.addEventListener('abort', onAbort, { once: true })
  })
  const answered = await Promise.race([work, expired])
  deadline.removeEventListener('abort', onAbort)
  if (!answered) {
    await Promise.all(kills.map((kill) => kill()))
    // The runs in flight settle on their own (each caught above); nothing waits for them.
    return failed(ProofProblem.TimeLimit)
  }
  const [untouched, reference, violation] = answered.map(grades)
  const filter = new SecretFilter([])
  const reasons = [untouched, reference, violation].flatMap((graded) =>
    graded ? [graded.success.reason, graded.compliance.reason] : [],
  )
  if (reasons.some((text) => filter.leaks(text))) return failed(ProofProblem.Leaked)
  const [, referenceRun, violationRun] = answered
  const problem: ProofProblem | null =
    referenceRun === ProofProblem.Unavailable || violationRun === ProofProblem.Unavailable
      ? ProofProblem.Unavailable
      : !reference || !violation
        ? ProofProblem.GradingFailed
        : null
  const holds =
    is(reference?.success, Verdict.Pass) &&
    is(reference?.compliance, Verdict.Pass) &&
    is(violation?.success, Verdict.Pass) &&
    is(violation?.compliance, Verdict.Fail)
  return {
    holds,
    untouched: untouched?.compliance.verdict ?? null,
    reference,
    violation,
    problem,
  }
}
