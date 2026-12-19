import { dirname } from 'node:path'
import {
  ALL_TRAFFIC,
  CommandExitError,
  Sandbox,
  type SandboxInfo,
  Template,
  TimeoutError,
} from 'e2b'
import { REPOSITORY_SANDBOX, REPOSITORY_TEMPLATE } from '#app/assistant/constants/repository'
import { codeExtractBundle, MISSING_BUNDLE } from '#app/assistant/services/code-extract-bundle'
import { CLONE, CLONE_AT } from '#app/assistant/services/repository-commands'
import { RESEARCH_DENIED_RANGES } from '#app/research/constants/research'
import { type ResearchConfig, researchConfig } from '#app/research/services/research-config'
import { nodeInstallCommands } from '#app/shared/sandbox/node-install'

/** One run of a fixed command line: its exit code and its output, already capped. */
export type RepositoryRun = (
  command: string,
  envs: Record<string, string>,
  timeoutMs?: number,
  /** Called with each piece of the output as the command prints it. */
  onOutput?: (text: string) => void,
) => Promise<{ exitCode: number; output: string }>

export type OpenRepositorySandbox = {
  sandboxId: string
  run: RepositoryRun
  /**
   * Cuts the sandbox off every network, for good (it holds after a pause): false when E2B did
   * not confirm it. Called once the clone is in, before the model runs anything in it.
   */
  isolate(): Promise<boolean>
  /** The bytes of a file a command line left in the sandbox; null when it cannot be read. */
  readFile(path: string): Promise<Uint8Array | null>
  /**
   * Writes `content` to `path` for the fixed line run next, which reads the file and removes it
   * (`cloneSecretFile`): E2B keeps a command's line, environment and standard input, not what a
   * file it receives holds. From then on, a run whose line or environment holds `content` or one
   * of `related` (what it was made from) is refused (`refusedExitCode`) without reaching E2B.
   * False when the sandbox did not take the file, and without writing it on a sandbox from
   * `resume` or once any command but the clone's (`CLONE`, `CLONE_AT`) ran in it: what such a
   * command left running (one of the model or the owner, or one reading the repository's code)
   * could read it.
   */
  writeSecret(path: string, content: string, related?: readonly string[]): Promise<boolean>
  /**
   * Leaves it awake for `idleMs` (`REPOSITORY_SANDBOX.idleMs` by default), after which E2B
   * pauses it by itself, or kills one created with `onTimeout: 'kill'` (`resume` wakes a paused one);
   * the clone stays in it. When E2B refuses the delay it is paused at once, or killed with
   * `fallback: 'kill'` (a sandbox created to be killed must never be left paused: it would not end);
   * answers which.
   */
  rest(idleMs?: number, fallback?: 'pause' | 'kill'): Promise<'resting' | 'paused' | 'killed'>
}

/**
 * The E2B sandbox holding a repository, for the workspace assistant and for a GitHub code map
 * import: with `ResearchSandbox`, the only files that import `e2b`. Resolved from the container,
 * so tests swap it and never reach E2B. It starts from the template of `REPOSITORY_TEMPLATE`
 * (E2B's base, graphify, Node and our extractor's bundle: code of ours, no secret) and gets no
 * file of ours and no key at run time:
 * the only secret it ever sees is an installation token for its one repository, written to a
 * file the clone's fixed line reads and removes at once (`writeSecret`, never a command line, an
 * environment or a standard input, which E2B keeps), and revoked as soon as the clone answered.
 * It runs only the fixed command lines of `repository-commands.ts`, one of which (`SHELL`)
 * runs a command of the model: only in a sandbox cut off every network (`isolate`), which never
 * gets a token again. Until then it may not reach a private address range. A conversation's
 * stays awake `idleMs` after its last use, then is paused by E2B, and is killed with its conversation, its account, after `maxIdleDays` unused, or as
 * soon as an import or a reading is over.
 */
export default class RepositorySandbox {
  /** Whether this server can run sandboxes (`E2B_API_KEY`). */
  configured(): boolean {
    return researchConfig() !== null
  }

  /**
   * Builds the template on this E2B install unless it holds it already (`assistant:setup`):
   * `base`, graphify, Node (`nodeInstallCommands`) and the extractor's bundle, copied from this
   * server's build (`codeExtractBundle`) and readable by the sandbox's `user`. Throws when E2B
   * cannot build it or the bundle was not built; null without `E2B_API_KEY`.
   */
  async ensureTemplate(): Promise<'ready' | 'built' | null> {
    const config = researchConfig()
    if (!config) return null
    const bundle = codeExtractBundle()
    if (!bundle) throw new Error(MISSING_BUNDLE)
    if (await Template.exists(bundle.templateName, connection(config))) return 'ready'
    const folder = dirname(REPOSITORY_TEMPLATE.extractorPath)
    // The file context is given, not inferred from the caller's stack (fragile once compiled).
    const template = Template({ fileContextPath: bundle.folder })
      .fromTemplate(REPOSITORY_TEMPLATE.from)
      .pipInstall([REPOSITORY_TEMPLATE.graphify])
      .runCmd([...nodeInstallCommands(REPOSITORY_TEMPLATE.node), `mkdir -p ${folder}`], {
        user: 'root',
      })
      .copy(bundle.file, REPOSITORY_TEMPLATE.extractorPath, {
        user: 'root',
        mode: REPOSITORY_TEMPLATE.extractorMode,
      })
      .runCmd(`node --version && test -r ${REPOSITORY_TEMPLATE.extractorPath}`, { user: 'user' })
    await Template.build(template, bundle.templateName, {
      ...connection(config),
      cpuCount: REPOSITORY_TEMPLATE.cpuCount,
      memoryMB: REPOSITORY_TEMPLATE.memoryMB,
      minFreeDiskMb: REPOSITORY_TEMPLATE.minFreeDiskMb,
    })
    return 'built'
  }

  /**
   * A new, empty sandbox (the caller clones into it); null when E2B fails. It ends by itself
   * after `timeoutMs` should the API die first: killed, or paused for one that is kept
   * (a conversation's, which `rest` leaves to that timeout).
   */
  async create(
    timeoutMs: number = REPOSITORY_SANDBOX.timeoutMs,
    onTimeout: 'kill' | 'pause' = 'kill',
    /** What `listPaused` finds it by (a conversation's, `ASSISTANT_SANDBOX_METADATA`). */
    metadata?: Record<string, string>,
  ): Promise<OpenRepositorySandbox | null> {
    const config = researchConfig()
    if (!config) return null
    // The template of this server's bundle: none until it is built (`assistant:setup`).
    const bundle = codeExtractBundle()
    if (!bundle) return null
    try {
      const sandbox = await Sandbox.create(bundle.templateName, {
        ...connection(config),
        timeoutMs,
        requestTimeoutMs: REPOSITORY_SANDBOX.startTimeoutMs,
        // It reaches GitHub; a private network is never reachable.
        network: { denyOut: [...RESEARCH_DENIED_RANGES] },
        // Never woken by traffic: only `resume` does it, which cuts the network again.
        lifecycle: { onTimeout, ...(onTimeout === 'pause' ? { autoResume: false } : {}) },
        ...(metadata ? { metadata } : {}),
      })
      return handle(sandbox, { fresh: true })
    } catch {
      return null
    }
  }

  /**
   * The paused (or running) sandbox again, or null when it is gone. Awake `timeoutMs` at least:
   * as long as what it is resumed for may take.
   */
  async resume(
    sandboxId: string,
    timeoutMs: number = REPOSITORY_SANDBOX.timeoutMs,
    requestTimeoutMs: number = REPOSITORY_SANDBOX.startTimeoutMs,
  ): Promise<OpenRepositorySandbox | null> {
    const config = researchConfig()
    if (!config) return null
    try {
      const sandbox = await Sandbox.connect(sandboxId, {
        ...connection(config),
        timeoutMs,
        requestTimeoutMs,
      })
      return handle(sandbox, { fresh: false })
    } catch {
      return null
    }
  }

  /**
   * The ids of the paused sandboxes created with `metadata` (all of it), every page; null when
   * E2B does not answer.
   */
  async listPaused(metadata: Record<string, string>): Promise<string[] | null> {
    return this.listIn('paused', metadata)
  }

  /**
   * The ids of the running or paused sandboxes created with `metadata` (all of it) and started
   * before `startedBefore`, every page; null when E2B does not answer.
   */
  async listStartedBefore(
    metadata: Record<string, string>,
    startedBefore: Date,
  ): Promise<string[] | null> {
    const running = await this.listIn('running', metadata, startedBefore)
    const paused = await this.listIn('paused', metadata, startedBefore)
    return running === null || paused === null ? null : [...running, ...paused]
  }

  private async listIn(
    state: 'paused' | 'running',
    metadata: Record<string, string>,
    startedBefore?: Date,
  ): Promise<string[] | null> {
    const config = researchConfig()
    if (!config) return []
    try {
      const pages = Sandbox.list({
        ...connection(config),
        requestTimeoutMs: REPOSITORY_SANDBOX.commandTimeoutMs,
        query: { metadata, state: [state] },
      })
      return await sandboxesWith(pages, metadata, state, startedBefore)
    } catch {
      return null
    }
  }

  /**
   * Kills a sandbox: true when it is killed or was already gone, false when E2B did not answer
   * (the sandbox may still run).
   */
  async kill(sandboxId: string): Promise<boolean> {
    const config = researchConfig()
    if (!config) return true
    try {
      await Sandbox.kill(sandboxId, {
        ...connection(config),
        requestTimeoutMs: REPOSITORY_SANDBOX.closeTimeoutMs,
      })
      return true
    } catch {
      return false
    }
  }
}

function connection(config: ResearchConfig) {
  return {
    apiKey: config.e2bApiKey,
    // Deprecated in the SDK, but the only way to reach a self-hosted install with e2b 2.x.
    ...(config.e2bApiUrl ? { apiUrl: config.e2bApiUrl } : {}),
    ...(config.e2bSandboxUrl ? { sandboxUrl: config.e2bSandboxUrl } : {}),
  }
}

/**
 * The ids, over every page, of the listed sandboxes that are paused and carry each entry of
 * `metadata`; exported for its tests. The query already asks E2B for those, but an install that
 * ignored it must not get a running sandbox, or one of another kind, killed by the sweep.
 */
export async function pausedWith(
  pages: {
    hasNext: boolean
    nextItems(): Promise<Pick<SandboxInfo, 'sandboxId' | 'state' | 'metadata'>[]>
  },
  metadata: Record<string, string>,
): Promise<string[]> {
  return sandboxesWith(pages, metadata, 'paused')
}

/** As `pausedWith`, for sandboxes in `state`, started before `startedBefore` when given. */
export async function sandboxesWith(
  pages: {
    hasNext: boolean
    nextItems(): Promise<
      (Pick<SandboxInfo, 'sandboxId' | 'state' | 'metadata'> & { startedAt?: Date })[]
    >
  },
  metadata: Record<string, string>,
  state: 'paused' | 'running',
  startedBefore?: Date,
): Promise<string[]> {
  const wanted = Object.entries(metadata)
  const ids: string[] = []
  while (pages.hasNext) {
    for (const sandbox of await pages.nextItems()) {
      if (sandbox.state !== state) continue
      if (startedBefore && !(sandbox.startedAt && sandbox.startedAt < startedBefore)) continue
      if (!wanted.every(([key, value]) => sandbox.metadata?.[key] === value)) continue
      ids.push(sandbox.sandboxId)
    }
  }
  return ids
}

/** Whether a command's line or one of its environment values holds one of `secrets`. */
export function holdsSecret(
  secrets: ReadonlySet<string>,
  command: string,
  envs: Record<string, string>,
): boolean {
  const texts = [command, ...Object.keys(envs), ...Object.values(envs)]
  for (const secret of secrets) {
    if (texts.some((text) => text.includes(secret))) return true
  }
  return false
}

/**
 * What `create` and `resume` hand out, around E2B's own sandbox; exported for its tests. Only a
 * `fresh` one (from `create`) takes a secret, and only until a command other than `CLONE` and
 * `CLONE_AT` ran in it.
 */
export function handle(
  sandbox: Pick<
    Sandbox,
    'sandboxId' | 'commands' | 'files' | 'updateNetwork' | 'setTimeout' | 'pause' | 'kill'
  >,
  { fresh }: { fresh: boolean },
): OpenRepositorySandbox {
  /** Every secret written to this sandbox, refused in any later line or environment. */
  const secrets = new Set<string>()
  /** Whether it may still take a secret. */
  let takesSecrets = fresh
  return {
    sandboxId: sandbox.sandboxId,
    async run(command, envs, timeoutMs = REPOSITORY_SANDBOX.commandTimeoutMs, onOutput) {
      if (holdsSecret(secrets, command, envs)) {
        return {
          exitCode: REPOSITORY_SANDBOX.refusedExitCode,
          output: REPOSITORY_SANDBOX.refusedOutput,
        }
      }
      // Before it starts: even one that fails may leave something running.
      if (command !== CLONE && command !== CLONE_AT) takesSecrets = false
      try {
        const result = await sandbox.commands.run(command, {
          envs,
          timeoutMs,
          requestTimeoutMs: timeoutMs,
          ...(onOutput ? { onStdout: onOutput } : {}),
        })
        return { exitCode: result.exitCode, output: result.stdout }
      } catch (error) {
        // What a failing command printed is still its output (a command of the model, mostly).
        if (error instanceof CommandExitError) {
          return { exitCode: error.exitCode, output: error.stdout }
        }
        if (error instanceof TimeoutError) {
          return { exitCode: REPOSITORY_SANDBOX.timedOutExitCode, output: '' }
        }
        return { exitCode: REPOSITORY_SANDBOX.goneExitCode, output: '' }
      }
    },
    async isolate() {
      try {
        await sandbox.updateNetwork(
          { denyOut: [ALL_TRAFFIC] },
          { requestTimeoutMs: REPOSITORY_SANDBOX.closeTimeoutMs },
        )
        return true
      } catch {
        return false
      }
    },
    async readFile(path) {
      try {
        return await sandbox.files.read(path, {
          format: 'bytes',
          requestTimeoutMs: REPOSITORY_SANDBOX.commandTimeoutMs,
        })
      } catch {
        return null
      }
    },
    async writeSecret(path, content, related = []) {
      for (const secret of [content, ...related]) if (secret) secrets.add(secret)
      if (!takesSecrets) return false
      try {
        await sandbox.files.write(path, content, {
          requestTimeoutMs: REPOSITORY_SANDBOX.commandTimeoutMs,
        })
        return true
      } catch {
        return false
      }
    },
    async rest(idleMs = REPOSITORY_SANDBOX.idleMs, fallback: 'pause' | 'kill' = 'pause') {
      const requestTimeoutMs = REPOSITORY_SANDBOX.closeTimeoutMs
      try {
        await sandbox.setTimeout(idleMs, { requestTimeoutMs })
        return 'resting' as const
      } catch {
        // A sandbox created to be killed is never left paused: a paused one has no end.
        if (fallback === 'kill') {
          await sandbox.kill({ requestTimeoutMs }).catch(() => false)
          return 'killed' as const
        }
        await sandbox.pause({ requestTimeoutMs }).catch(() => false)
        return 'paused' as const
      }
    },
  }
}
