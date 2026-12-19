import app from '@adonisjs/core/services/app'
import { REPOSITORY_SANDBOX } from '#app/assistant/constants/repository'
import {
  CLONE_AT,
  cloneSecretFile,
  READ_FILE,
  SHELL,
} from '#app/assistant/services/repository-commands'
import RepositorySandbox, {
  type OpenRepositorySandbox,
} from '#app/assistant/services/repository-sandbox'

/*
 * A stand-in for the sandbox the source of a drawing, a review or a requirement verdict is read in
 * (`readSource`, `viewSource`, a requirement review session): it records what it is asked and
 * answers each file through `read`. A sandbox it created can be resumed (`resume`), as a
 * requirement review session does, until it is killed or expired (`expire`); a resumed one
 * refuses any secret, as the real handle of `resume` does (`fresh: false`), and so does a fresh
 * one once a command other than the clone ran in it. `listed` stands for what E2B lists. The
 * command lines themselves run for real in `tests/unit/assistant/repository-commands.spec.ts`.
 * E2B is never reached.
 */

/**
 * One file asked for: `owner/name`, the commit fetched and the credential written for the fetch
 * (`cloneCredential`), if any.
 */
export type SourceRead = {
  repository: string
  commit: string
  path: string
  credential: string | undefined
}

/**
 * The file's text, null for a file the sandbox does not give, 'gone' when it stops answering,
 * 'timeout' when the read outlives its timeout (`REPOSITORY_SANDBOX.timedOutExitCode`).
 */
export type SourceAnswer = string | null | 'gone' | 'timeout'

export class FakeSourceSandboxes extends RepositorySandbox {
  /** The environment of every fetch of a commit. */
  fetches: Record<string, string>[] = []
  /** Every command line run, with its environment. */
  runs: { command: string; envs: Record<string, string>; timeoutMs?: number }[] = []
  /** Every secret a sandbox took (`writeSecret`), in order. */
  writes: { path: string; content: string }[] = []
  /** Every secret a sandbox refused: a resumed one, or one a command other than the clone ran in. */
  refusedWrites: { path: string; content: string }[] = []
  killed = 0
  /** The ids killed, in order (asked, answered or not). */
  killedIds: string[] = []
  /** False: E2B starts no sandbox. */
  available = true
  /** True: the sandbox does not take a secret (`writeSecret` answers false). */
  writeFails = false
  /** True: E2B does not confirm a sandbox cut off (`isolate` answers false). */
  isolateFails = false
  /** True: E2B does not answer a kill (`kill` answers false; the sandbox lives on). */
  killFails = false
  /** True: E2B refuses a new delay (`rest` kills or pauses the sandbox). */
  restRefused = false
  /** What fetching the commit exits with. */
  fetchExitCode = 0
  /**
   * What happened in the sandboxes, in order: 'fetch', 'read' (once), 'isolate', 'resume',
   * `rest <ms> <fallback>`, then each command of the model.
   */
  events: string[] = []
  /** What a command of the model prints. */
  shellOutput = 'src/ledger.ts:4: charge()\n'
  /** How `create` was asked to end each sandbox, and what it lists it by. */
  created: { timeoutMs?: number; onTimeout?: string; metadata?: Record<string, string> }[] = []
  /** Every `resume`, answered or not. */
  resumed: { sandboxId: string; timeoutMs?: number; requestTimeoutMs?: number }[] = []
  /**
   * What E2B lists (`listStartedBefore`) beside the sandboxes alive, as a test plants them: other
   * sandboxes, with the metadata they were created with.
   */
  listed: { sandboxId: string; metadata: Record<string, string> }[] = []
  /** The sandboxes still alive (created, neither killed nor expired), with what they fetched. */
  private alive = new Map<
    string,
    { fetched: Record<string, string>; credential?: string; metadata?: Record<string, string> }
  >()
  private count = 0

  constructor(private read: (read: SourceRead) => SourceAnswer) {
    super()
  }

  configured() {
    return true
  }

  /** Marks a sandbox gone, as E2B ending it by itself would. */
  expire(sandboxId: string) {
    this.alive.delete(sandboxId)
  }

  /** Whether a sandbox is still alive. */
  isAlive(sandboxId: string) {
    return this.alive.has(sandboxId)
  }

  async create(
    timeoutMs?: number,
    onTimeout?: 'kill' | 'pause',
    metadata?: Record<string, string>,
  ): Promise<OpenRepositorySandbox | null> {
    if (!this.available) return null
    this.created.push({ timeoutMs, onTimeout, metadata })
    this.count += 1
    // The first keeps the id the other specs know.
    const sandboxId = this.count === 1 ? 'sbx-source' : `sbx-source-${String(this.count)}`
    this.alive.set(sandboxId, { fetched: {}, ...(metadata ? { metadata } : {}) })
    return this.handle(sandboxId, true)
  }

  async resume(
    sandboxId: string,
    timeoutMs?: number,
    requestTimeoutMs?: number,
  ): Promise<OpenRepositorySandbox | null> {
    this.resumed.push({ sandboxId, timeoutMs, requestTimeoutMs })
    if (!this.alive.has(sandboxId)) return null
    this.events.push('resume')
    return this.handle(sandboxId, false)
  }

  /** As E2B: the sandboxes (alive or planted) created with every entry of `metadata`. */
  async listStartedBefore(metadata: Record<string, string>): Promise<string[] | null> {
    const wanted = Object.entries(metadata)
    const matches = (held?: Record<string, string>) =>
      wanted.every(([key, value]) => held?.[key] === value)
    return [
      ...[...this.alive].filter(([, held]) => matches(held.metadata)).map(([id]) => id),
      ...this.listed.filter((entry) => matches(entry.metadata)).map((entry) => entry.sandboxId),
    ]
  }

  private handle(sandboxId: string, fresh: boolean): OpenRepositorySandbox {
    let written: string | undefined
    let takesSecrets = fresh
    const state = () => this.alive.get(sandboxId)
    return {
      sandboxId,
      run: async (command, envs, timeoutMs) => {
        this.runs.push({ command, envs, timeoutMs })
        const held = state()
        if (!held) return { exitCode: REPOSITORY_SANDBOX.goneExitCode, output: '' }
        if (command !== CLONE_AT) takesSecrets = false
        if (command === CLONE_AT) {
          held.fetched = envs
          // The line reads the file and removes it.
          held.credential = written
          written = undefined
          this.fetches.push(envs)
          this.events.push('fetch')
          return { exitCode: this.fetchExitCode, output: `${envs.REPO_COMMIT ?? ''}\n` }
        }
        if (command === SHELL) {
          this.events.push(`$ ${envs.SHELL_COMMAND ?? ''}`)
          // Nothing of ours but the command and where to run it.
          return Object.keys(envs).sort().join() === 'REPO_ROOT,SHELL_COMMAND'
            ? { exitCode: 0, output: this.shellOutput }
            : { exitCode: 1, output: '' }
        }
        if (command !== READ_FILE) return { exitCode: 1, output: '' }
        if (!this.events.includes('read')) this.events.push('read')
        const answer = this.read({
          repository: (held.fetched.REPO_URL ?? '').replace(/^https:\/\/github\.com\/|\.git$/g, ''),
          commit: held.fetched.REPO_COMMIT ?? '',
          path: envs.READ_PATH ?? '',
          credential: held.credential,
        })
        if (answer === 'gone') return { exitCode: REPOSITORY_SANDBOX.goneExitCode, output: '' }
        if (answer === 'timeout') {
          return { exitCode: REPOSITORY_SANDBOX.timedOutExitCode, output: '' }
        }
        return answer === null ? { exitCode: 1, output: '' } : { exitCode: 0, output: answer }
      },
      readFile: async () => null,
      writeSecret: async (path, content) => {
        if (!takesSecrets) {
          this.refusedWrites.push({ path, content })
          return false
        }
        this.writes.push({ path, content })
        if (this.writeFails) return false
        if (path === cloneSecretFile(REPOSITORY_SANDBOX.root)) written = content
        return true
      },
      isolate: async () => {
        this.events.push('isolate')
        return !this.isolateFails
      },
      rest: async (idleMs, fallback) => {
        this.events.push(
          `rest ${String(idleMs ?? REPOSITORY_SANDBOX.idleMs)}${fallback ? ` ${fallback}` : ''}`,
        )
        if (!this.restRefused) return 'resting' as const
        if (fallback === 'kill') {
          this.alive.delete(sandboxId)
          return 'killed' as const
        }
        return 'paused' as const
      },
    }
  }

  async kill(sandboxId?: string) {
    this.killed += 1
    if (sandboxId) this.killedIds.push(sandboxId)
    if (this.killFails) return false
    if (sandboxId) {
      this.alive.delete(sandboxId)
      this.listed = this.listed.filter((entry) => entry.sandboxId !== sandboxId)
    }
    return true
  }
}

/** Swaps the sandboxes for a fake answering through `read`; restore `RepositorySandbox` after. */
export function useFakeSourceSandbox(read: (read: SourceRead) => SourceAnswer) {
  const sandboxes = new FakeSourceSandboxes(read)
  app.container.swap(RepositorySandbox, () => sandboxes)
  return sandboxes
}
