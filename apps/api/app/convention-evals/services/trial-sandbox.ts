import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import app from '@adonisjs/core/services/app'
import {
  type FinalState,
  type GeneratedTask,
  type Grade,
  type TrialGrades,
  Verdict,
} from '@coreloom-uml/catalog/evals'
import { z } from 'zod'
import { CONVENTION_EVAL_LIMITS } from '#app/convention-evals/constants/convention-evals'
import { EVAL_SANDBOX_PATHS, SCRIPT_VERDICT } from '#app/convention-evals/constants/eval-sandbox'
import {
  BASE_ENVS,
  CAPTURE,
  DENY_SUDO,
  GRADE,
  GRADE_SCRIPTS,
  SETUP,
  SETUP_FILES,
  STOP_AGENT,
} from '#app/convention-evals/services/eval-commands'
import EvalSandboxes, { type OpenEvalSandbox } from '#app/convention-evals/services/eval-sandbox'
import { packFolder } from '#app/convention-evals/services/grader-bundle'

const gradeSchema = z.object({
  verdict: z.enum(['pass', 'fail', 'not-applicable']),
  reason: z.string().max(10_000),
})
const gradesSchema = z.object({ success: gradeSchema, compliance: gradeSchema })

/**
 * A generated task's grader as its exit code says (`SCRIPT_VERDICT`), its capped output as the
 * reason. Null for any other code (124 is a timeout), and for "not applicable" where the grader
 * may not answer it (`success`): a grading failure, never a verdict.
 */
export function scriptGrade(
  code: number,
  output: string,
  allowNotApplicable: boolean,
): Grade | null {
  const reason = output.trim()
  if (code === SCRIPT_VERDICT.pass) return { verdict: Verdict.Pass, reason }
  if (code === SCRIPT_VERDICT.fail) return { verdict: Verdict.Fail, reason }
  if (code === SCRIPT_VERDICT.notApplicable && allowNotApplicable) {
    return { verdict: Verdict.NotApplicable, reason }
  }
  return null
}

/** A trial's workspace (`repo` and its bare `origin.git`) as the sandbox unpacks it. */
export async function packWorkspace(state: FinalState, stage: string): Promise<Buffer> {
  await mkdir(stage, { recursive: true })
  try {
    // Symbolic links are copied as links, never followed: nothing outside the state is read.
    await cp(state.root, join(stage, 'repo'), { recursive: true, verbatimSymlinks: true })
    await cp(state.remote, join(stage, 'origin.git'), { recursive: true, verbatimSymlinks: true })
    return await packFolder(stage, ['repo', 'origin.git'])
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

/**
 * A new sandbox cut off every network (confirmed), `DENY_SUDO` run, then `prepare`; null when E2B
 * could not give one or `prepare` answered null (the sandbox then killed). It renews itself every
 * `sandboxRenewMs` until `close`, so it ends `sandboxTimeoutMs` after its last renewal should
 * this process die.
 */
async function openSandbox<T>(
  meta: { runId: number; accountId: number },
  prepare: (sandbox: OpenEvalSandbox) => Promise<T | null>,
): Promise<{ sandbox: OpenEvalSandbox; prepared: T; close(): Promise<void> } | null> {
  const sandboxes = await app.container.make(EvalSandboxes)
  const sandbox = await sandboxes.create(meta)
  if (!sandbox) return null
  const renewal = setInterval(() => {
    void sandbox.renew()
  }, CONVENTION_EVAL_LIMITS.sandboxRenewMs)
  const close = async () => {
    clearInterval(renewal)
    await sandbox.kill()
  }
  const isolated =
    (await sandbox.isolate()) &&
    (
      await sandbox.run(
        DENY_SUDO,
        {},
        { user: 'root', timeoutMs: CONVENTION_EVAL_LIMITS.sandboxAdminMs },
      )
    ).exitCode === 0
  const prepared = isolated ? await prepare(sandbox).catch(() => null) : null
  if (prepared === null) {
    await close()
    return null
  }
  return { sandbox, prepared, close }
}

/** A new sandbox for a trial holding the workspace (see `openSandbox`). */
export async function openTrialSandbox(
  meta: { runId: number; accountId: number },
  workspace: Buffer,
): Promise<{ sandbox: OpenEvalSandbox; close(): Promise<void> } | null> {
  const opened = await openSandbox(meta, async (sandbox) =>
    (await sandbox.upload(EVAL_SANDBOX_PATHS.trialArchive, workspace)) &&
    (await sandbox.run(SETUP, { ...BASE_ENVS })).exitCode === 0
      ? true
      : null,
  )
  return opened && { sandbox: opened.sandbox, close: opened.close }
}

/** A commit id as `git rev-parse` prints it (SHA-1 or SHA-256). */
const COMMIT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/

/**
 * A new sandbox holding a generated task's files as a repository (`SETUP_FILES`: committed as
 * the base commit, pushed to a bare `origin`), `base` being that commit's id; `hooks` turns the
 * workspace's Git hooks on. The files are packed with `tar` here, never with git: git runs only
 * in the sandbox. Null when a path would leave the folder or the sandbox could not be set up.
 */
export async function openFilesSandbox(
  meta: { runId: number; accountId: number },
  files: Record<string, string>,
  options: { hooks?: boolean } = {},
): Promise<{ sandbox: OpenEvalSandbox; base: string; close(): Promise<void> } | null> {
  const archive = await packFiles(files)
  if (!archive) return null
  const opened = await openSandbox(meta, async (sandbox) => {
    // Uploaded as the user: `SETUP_FILES` runs as the user and deletes it.
    if (!(await sandbox.upload(EVAL_SANDBOX_PATHS.filesArchive, archive))) return null
    const setup = await sandbox.run(
      SETUP_FILES,
      { ...BASE_ENVS, ...(options.hooks ? { HOOKS: '1' } : {}) },
      { timeoutMs: CONVENTION_EVAL_LIMITS.sandboxAdminMs },
    )
    const base = setup.output.trim().split('\n').at(-1) ?? ''
    return setup.exitCode === 0 && COMMIT_ID.test(base) ? base : null
  })
  return opened && { sandbox: opened.sandbox, base: opened.prepared, close: opened.close }
}

/** The files as one gzipped tarball; null when a path would leave the folder. */
async function packFiles(files: Record<string, string>): Promise<Buffer | null> {
  const stage = await mkdtemp(join(tmpdir(), 'coreloom-files-'))
  try {
    for (const [path, content] of Object.entries(files)) {
      const target = resolve(stage, path)
      if (!target.startsWith(`${stage}${sep}`)) return null
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, content)
    }
    return await packFolder(stage, ['.'])
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

/** A grader may rewrite the codes the root-written line carries: read as untrusted. */
const graderSchema = z.object({
  code: z.number().int(),
  output: z.string().max(CONVENTION_EVAL_LIMITS.scriptOutputMaxBytes),
})
const scriptGradesSchema = z.object({ success: graderSchema, compliance: graderSchema })

/** A generated task's graders as one tarball (`success.sh`, `compliance.sh`), packed without git. */
export async function packScripts(task: GeneratedTask): Promise<Buffer> {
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
function readScriptGrades(text: string): TrialGrades | null {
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
 * Uploads a generated task's graders (`packScripts`) as root and runs them (`GRADE_SCRIPTS`) from
 * `base`, once the model's processes are stopped. `unavailable` when the upload failed, null when
 * the graders gave no two verdicts.
 */
export async function runScriptGraders(
  sandbox: OpenEvalSandbox,
  scripts: Buffer,
  base: string,
): Promise<TrialGrades | null | 'unavailable'> {
  if (!(await sandbox.upload(EVAL_SANDBOX_PATHS.scriptArchive, scripts, 'root'))) {
    return 'unavailable'
  }
  const graded = await sandbox.run(
    GRADE_SCRIPTS,
    { ...BASE_ENVS, BASE_COMMIT: base },
    { user: 'root', timeoutMs: (2 * CONVENTION_EVAL_LIMITS.gradeSeconds + 30) * 1000 },
  )
  return graded.exitCode === 0 ? readScriptGrades(graded.output) : null
}

/**
 * A trial's final state as `CAPTURE` prints it, read in its sandbox once whatever the model left
 * running is stopped. Null when the model's processes would not stop or the capture failed.
 */
export async function captureWork(sandbox: OpenEvalSandbox, base: string): Promise<string | null> {
  const stopped = await sandbox.run(
    STOP_AGENT,
    {},
    { user: 'root', timeoutMs: CONVENTION_EVAL_LIMITS.sandboxAdminMs },
  )
  if (stopped.exitCode !== 0) return null
  const captured = await sandbox.run(
    CAPTURE,
    { ...BASE_ENVS, BASE_COMMIT: base },
    { user: 'root', timeoutMs: (CONVENTION_EVAL_LIMITS.captureSeconds + 15) * 1000 },
  )
  return captured.exitCode === 0 ? captured.output : null
}

/**
 * Grades a generated task's trial in its sandbox: whatever the model left running is stopped,
 * then its own graders run as root (`runScriptGraders`). Null when they did not answer.
 */
export async function gradeScriptsInSandbox(
  sandbox: OpenEvalSandbox,
  input: { scripts: Buffer; base: string },
): Promise<TrialGrades | null> {
  const stopped = await sandbox.run(
    STOP_AGENT,
    {},
    { user: 'root', timeoutMs: CONVENTION_EVAL_LIMITS.sandboxAdminMs },
  )
  if (stopped.exitCode !== 0) return null
  const graded = await runScriptGraders(sandbox, input.scripts, input.base)
  return graded === 'unavailable' ? null : graded
}

/**
 * Grades the trial in its sandbox: whatever the model left running is stopped, the trial is
 * handed to root, and the graders run there on the agent's repository and code. Null when they
 * did not answer.
 */
export async function gradeInSandbox(
  sandbox: OpenEvalSandbox,
  input: { taskId: string; base: string; graderArchive: Buffer },
): Promise<TrialGrades | null> {
  const stopped = await sandbox.run(
    STOP_AGENT,
    {},
    { user: 'root', timeoutMs: CONVENTION_EVAL_LIMITS.sandboxAdminMs },
  )
  if (stopped.exitCode !== 0) return null
  if (!(await sandbox.upload(EVAL_SANDBOX_PATHS.graderArchive, input.graderArchive, 'root'))) {
    return null
  }
  const graded = await sandbox.run(
    GRADE,
    { ...BASE_ENVS, TASK_ID: input.taskId, BASE_COMMIT: input.base },
    { user: 'root', timeoutMs: (CONVENTION_EVAL_LIMITS.gradeSeconds + 15) * 1000 },
  )
  if (graded.exitCode !== 0) return null
  try {
    const parsed = gradesSchema.safeParse(JSON.parse(graded.output.trim()))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
