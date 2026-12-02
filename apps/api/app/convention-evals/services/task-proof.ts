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
import { CONVENTION_EVAL_LIMITS } from '#app/convention-evals/constants/convention-evals'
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
  /** A sandbox could not be opened or set up. */
  Unavailable: 'unavailable',
  /** A grader gave no verdict (a timeout, an exit code it may not answer, no answer at all). */
  GradingFailed: 'grading_failed',
  /** A reason held a secret: every output is dropped. */
  Leaked: 'leaked',
} as const

/**
 * Whether a generated task tells its two solutions apart: the reference passes both graders, the
 * violation passes `success` and fails `compliance`. `untouched` is `compliance` on the workspace
 * as given. `problem` is a `ProofProblem`, or null when every grader answered.
 */
export type TaskProof = {
  holds: boolean
  untouched: Verdict | null
  reference: TrialGrades | null
  violation: TrialGrades | null
  problem: string | null
}

/** A grader may rewrite the codes the root-written line carries: read as untrusted. */
const graderSchema = z.object({
  code: z.number().int(),
  output: z.string().max(CONVENTION_EVAL_LIMITS.scriptOutputMaxBytes),
})
const scriptGradesSchema = z.object({ success: graderSchema, compliance: graderSchema })

/** One sandbox's answer: null when it could not be opened, `grades` null when a grader failed. */
type Graded = { grades: TrialGrades | null } | null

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
 * workspace), whatever it left is stopped, then both graders run as root. Killed in a `finally`.
 */
async function gradeSolution(
  task: GeneratedTask,
  accountId: number,
  scripts: Buffer,
  solution: string | null,
): Promise<Graded> {
  // A proof belongs to no run: the sweep finds its sandbox by purpose, not by run.
  const opened = await openFilesSandbox({ runId: 0, accountId }, task.files)
  if (!opened) return null
  const { sandbox, base, close } = opened
  try {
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
      if (stopped.exitCode !== 0) return { grades: null }
    }
    if (!(await sandbox.upload(EVAL_SANDBOX_PATHS.scriptArchive, scripts, 'root'))) {
      return { grades: null }
    }
    const graded = await sandbox.run(
      GRADE_SCRIPTS,
      { ...BASE_ENVS, BASE_COMMIT: base },
      { user: 'root', timeoutMs: (2 * CONVENTION_EVAL_LIMITS.gradeSeconds + 30) * 1000 },
    )
    return { grades: graded.exitCode === 0 ? readGrades(graded.output) : null }
  } finally {
    await close()
  }
}

const reasons = (graded: Graded) =>
  graded?.grades ? [graded.grades.success.reason, graded.grades.compliance.reason] : []

const is = (grade: Grade | undefined, verdict: Verdict) => grade?.verdict === verdict

/**
 * Proves a generated task in three sandboxes of its files, run at once so the proof takes about
 * one sandbox's time: the untouched workspace, the reference solution, the violation.
 */
export async function proveTask(task: GeneratedTask, accountId: number): Promise<TaskProof> {
  const scripts = await packScripts(task)
  const [untouched, reference, violation] = await Promise.all(
    [null, task.reference, task.violation].map((solution) =>
      gradeSolution(task, accountId, scripts, solution).catch((): Graded => null),
    ),
  )
  const filter = new SecretFilter([])
  if ([untouched, reference, violation].flatMap(reasons).some((text) => filter.leaks(text))) {
    return {
      holds: false,
      untouched: null,
      reference: null,
      violation: null,
      problem: ProofProblem.Leaked,
    }
  }
  const proof = {
    untouched: untouched?.grades?.compliance.verdict ?? null,
    reference: reference?.grades ?? null,
    violation: violation?.grades ?? null,
  }
  const problem =
    !untouched || !reference || !violation
      ? ProofProblem.Unavailable
      : !proof.reference || !proof.violation
        ? ProofProblem.GradingFailed
        : null
  const holds =
    is(proof.reference?.success, Verdict.Pass) &&
    is(proof.reference?.compliance, Verdict.Pass) &&
    is(proof.violation?.success, Verdict.Pass) &&
    is(proof.violation?.compliance, Verdict.Fail)
  return { holds, ...proof, problem }
}
