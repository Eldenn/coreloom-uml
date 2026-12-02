import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type GeneratedTask,
  type Grade,
  type TrialGrades,
  Verdict,
} from '@coreloom-uml/catalog/evals'
import { z } from 'zod'
import {
  CONVENTION_EVAL_LIMITS,
  PROOF_LIMITS,
} from '#app/convention-evals/constants/convention-evals'
import { EVAL_SANDBOX_PATHS } from '#app/convention-evals/constants/eval-sandbox'
import {
  BASE_ENVS,
  GRADE_SCRIPTS,
  SOLVE,
  STOP_AGENT,
} from '#app/convention-evals/services/eval-commands'
import { packFolder } from '#app/convention-evals/services/grader-bundle'
import { SecretFilter } from '#app/convention-evals/services/output-filter'
import { openFilesSandbox, scriptGrade } from '#app/convention-evals/services/trial-sandbox'

export const ProofProblem = {
  /** A sandbox could not be opened, set up or handed to the graders. */
  Unavailable: 'unavailable',
  /** A grader gave no verdict (a timeout, an exit code it may not answer, no answer at all). */
  GradingFailed: 'grading_failed',
  /** A reason held a secret: every output is dropped. */
  Leaked: 'leaked',
  /** The whole proof passed `PROOF_LIMITS.totalMs`: the solutions or graders must be faster. */
  TimeLimit: 'time_limit',
} as const
export type ProofProblem = (typeof ProofProblem)[keyof typeof ProofProblem]

/**
 * Whether a generated task tells its two solutions apart: the reference passes both graders, the
 * violation passes `success` and fails `compliance`. `untouched` is `compliance` on the workspace
 * as given: informational only, null when its sandbox failed, and never part of `holds` or
 * `problem`, which are about the reference and the violation alone.
 */
export type TaskProof = {
  holds: boolean
  untouched: Verdict | null
  reference: TrialGrades | null
  violation: TrialGrades | null
  problem: ProofProblem | null
}

/** A grader may rewrite the codes the root-written line carries: read as untrusted. */
const graderSchema = z.object({
  code: z.number().int(),
  output: z.string().max(CONVENTION_EVAL_LIMITS.scriptOutputMaxBytes),
})
const scriptGradesSchema = z.object({ success: graderSchema, compliance: graderSchema })

/** One sandbox's answer: both verdicts, or why there are none. */
type Graded = TrialGrades | typeof ProofProblem.Unavailable | typeof ProofProblem.GradingFailed

/** The graders' tarball (`success.sh`, `compliance.sh`), packed without git. */
async function packScripts(task: GeneratedTask): Promise<Buffer> {
  const stage = await mkdtemp(join(tmpdir(), 'coreloom-scripts-'))
  try {
    await writeFile(join(stage, 'success.sh'), task.success)
    await writeFile(join(stage, 'compliance.sh'), task.compliance)
    return await packFolder(stage, ['success.sh', 'compliance.sh'])
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

/** Both graders' verdicts from `GRADE_SCRIPTS`'s line; null for anything but two verdicts. */
function readGrades(text: string): TrialGrades | null {
  let parsed: z.output<typeof scriptGradesSchema>
  try {
    const result = scriptGradesSchema.safeParse(JSON.parse(text.trim()))
    if (!result.success) return null
    parsed = result.data
  } catch {
    return null
  }
  const success = scriptGrade(parsed.success.code, parsed.success.output, false)
  const compliance = scriptGrade(parsed.compliance.code, parsed.compliance.output, true)
  return success && compliance ? { success, compliance } : null
}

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
    if (!(await sandbox.upload(EVAL_SANDBOX_PATHS.scriptArchive, scripts, 'root'))) {
      return ProofProblem.Unavailable
    }
    const graded = await sandbox.run(
      GRADE_SCRIPTS,
      { ...BASE_ENVS, BASE_COMMIT: base },
      { user: 'root', timeoutMs: (2 * CONVENTION_EVAL_LIMITS.gradeSeconds + 30) * 1000 },
    )
    return (graded.exitCode === 0 ? readGrades(graded.output) : null) ?? ProofProblem.GradingFailed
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
