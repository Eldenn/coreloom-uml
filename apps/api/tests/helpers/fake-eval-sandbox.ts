import { gunzipSync } from 'node:zlib'
import app from '@adonisjs/core/services/app'
import type { TrialGrades } from '@coreloom-uml/catalog/evals'
import {
  CAPTURE,
  DENY_SUDO,
  GRADE,
  SETUP,
  SETUP_FILES,
  SHELL,
  STOP_AGENT,
} from '#app/convention-evals/services/eval-commands'
import EvalSandboxes, {
  type ListedSandbox,
  type OpenEvalSandbox,
} from '#app/convention-evals/services/eval-sandbox'

export const PASSING_GRADES: TrialGrades = {
  success: { verdict: 'pass', reason: 'every check passed' },
  compliance: { verdict: 'pass', reason: 'every subject is a Conventional Commit' },
}

type Run = { command: string; envs: Record<string, string>; user: string }

/** The base commit `SETUP_FILES` answers by default. */
export const FAKE_BASE = 'b'.repeat(40)

/**
 * Stands in for E2B in the convention tests' specs: every sandbox is a record of what was asked
 * of it. The fixed command lines answer as a working sandbox would (`SETUP` and `STOP_AGENT`
 * succeed, `SETUP_FILES` answers `FAKE_BASE`, `CAPTURE` an empty work, `GRADE` answers `grades`),
 * a command of the model answers `shell(command)`.
 */
export class FakeEvalSandboxes {
  created: { runId: number; accountId: number }[] = []
  isolated = 0
  killed: string[] = []
  runs: Run[] = []
  /** Every upload with a copy of its bytes, as sent (a gzipped tarball, for the archives). */
  uploads: { path: string; bytes: number; data: Buffer; user: string }[] = []
  /** What `list` answers, by the metadata it is asked for (all of it must match). */
  listed: ListedSandbox[] = []
  listQueries: Record<string, string>[] = []

  constructor(
    readonly options: {
      shell?: (command: string) => { exitCode: number; output: string }
      grades?: TrialGrades | null
      createFails?: boolean
      isolateFails?: boolean
      /** Answers a command before the defaults do, by the sandbox it runs in; undefined falls through. */
      answer?: (
        command: string,
        envs: Record<string, string>,
        sandboxId: string,
      ) =>
        | { exitCode: number; output: string }
        | Promise<{ exitCode: number; output: string }>
        | undefined
    } = {},
  ) {}

  install() {
    app.container.swap(EvalSandboxes, () => {
      const fake = new EvalSandboxes()
      fake.configured = () => true
      fake.ensureTemplate = async () => 'ready'
      fake.create = async (meta) => this.create(meta)
      fake.list = async (metadata) => {
        this.listQueries.push(metadata)
        return this.listed.filter((item) =>
          Object.entries(metadata).every(([key, value]) => item.metadata[key] === value),
        )
      }
      fake.kill = async (sandboxId) => {
        this.killed.push(sandboxId)
      }
      return fake
    })
    return this
  }

  restore() {
    app.container.restore(EvalSandboxes)
  }

  /** The commands of the model, in the order they ran. */
  get modelCommands(): string[] {
    return this.runs
      .filter((run) => run.command === SHELL)
      .map((run) => run.envs.SHELL_COMMAND ?? '')
  }

  /**
   * Whether `secret` reached any sandbox: in a command line, an env's name or value, or the bytes
   * of an upload, a gzipped one searched once unpacked too (a tarball stores its files as is).
   */
  holds(secret: string): boolean {
    const inRuns = this.runs.some(
      (run) =>
        run.command.includes(secret) ||
        Object.entries(run.envs).some(
          ([name, value]) => name.includes(secret) || value.includes(secret),
        ),
    )
    return (
      inRuns ||
      this.uploads.some((upload) => unpacked(upload.data).some((bytes) => bytes.includes(secret)))
    )
  }

  private create(meta: { runId: number; accountId: number }): OpenEvalSandbox | null {
    if (this.options.createFails) return null
    this.created.push(meta)
    const sandboxId = `sbx-${String(this.created.length)}`
    return {
      sandboxId,
      run: async (command, envs, runOptions = {}) => {
        this.runs.push({ command, envs, user: runOptions.user ?? 'user' })
        const answered = await this.options.answer?.(command, envs, sandboxId)
        if (answered) return answered
        if (
          command === SETUP ||
          command === STOP_AGENT ||
          command === DENY_SUDO ||
          command === CAPTURE
        ) {
          return { exitCode: 0, output: '' }
        }
        if (command === SETUP_FILES) return { exitCode: 0, output: `${FAKE_BASE}\n` }
        if (command === GRADE) {
          const grades = this.options.grades === undefined ? PASSING_GRADES : this.options.grades
          return grades
            ? { exitCode: 0, output: `${JSON.stringify(grades)}\n` }
            : { exitCode: 1, output: '' }
        }
        if (command === SHELL) {
          return this.options.shell?.(envs.SHELL_COMMAND ?? '') ?? { exitCode: 0, output: 'ok' }
        }
        return { exitCode: 127, output: '' }
      },
      isolate: async () => {
        this.isolated++
        return !this.options.isolateFails
      },
      upload: async (path, data, user = 'user') => {
        this.uploads.push({ path, bytes: data.byteLength, data: Buffer.from(data), user })
        return true
      },
      renew: async () => {},
      kill: async () => {
        this.killed.push(sandboxId)
      },
    }
  }
}

/** An upload's bytes and, when they are gzip (magic `1f 8b`), their gunzipped form too. */
function unpacked(data: Buffer): Buffer[] {
  if (data[0] !== 0x1f || data[1] !== 0x8b) return [data]
  return [data, gunzipSync(data)]
}
