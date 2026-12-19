import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import app from '@adonisjs/core/services/app'
import { CLONE, EXTRACT, extractFile, MAP } from '#app/assistant/services/repository-commands'
import RepositorySandbox, {
  type OpenRepositorySandbox,
} from '#app/assistant/services/repository-sandbox'

/*
 * A stand-in for the sandboxes a GitHub code map import runs in: it records the command lines
 * it is given and answers what a sandbox would (the lines themselves are run for real in
 * `tests/unit/assistant/repository-commands.spec.ts`). E2B is never reached.
 */

/** The commit the fake clone reports. */
export const MAPPED_SHA = '0123456789abcdef0123456789abcdef01234567'

/** graphify's own output on part of this repository (see `packages/codemap/fixtures`). */
const GRAPH = readFileSync(app.makePath('../../packages/codemap/fixtures/adonis-graph.json'))

/** A map of format version 2, as `EXTRACT` writes one: a route served by a controller method. */
export const EXTRACTED_MAP = {
  header: {
    version: 2,
    extractor: { name: 'graphify+code-extract', version: '0.9.108+1' },
    nodeCount: 3,
    edgeCount: 2,
  },
  nodes: [
    { key: 'app:apps/api', name: '@coreloom-uml/api', kind: 'app', path: 'apps/api' },
    {
      key: 'apps/api/app/projects/controllers/projects-controller.ts',
      name: 'projects-controller.ts',
      kind: 'file',
      path: 'apps/api/app/projects/controllers/projects-controller.ts',
      contentHash: 'd'.repeat(64),
    },
    {
      key: 'route:apps/api GET /projects',
      name: 'GET /projects',
      kind: 'route',
      path: 'apps/api/start/routes.ts',
      line: 142,
      route: { method: 'GET', path: '/projects' },
    },
  ],
  edges: [
    {
      from: 'app:apps/api',
      to: 'apps/api/app/projects/controllers/projects-controller.ts',
      kind: 'contains',
      confidence: 'extracted',
    },
    {
      from: 'apps/api/app/projects/controllers/projects-controller.ts',
      to: 'route:apps/api GET /projects',
      kind: 'serves',
      confidence: 'extracted',
    },
  ],
}

type Answer = { exitCode: number; output: string }

export class FakeMapSandboxes extends RepositorySandbox {
  /** Every command line run, with its environment as the sandbox would get it. */
  runs: { command: string; envs: Record<string, string> }[] = []
  killed: string[] = []
  /** Every secret written to a sandbox (`writeSecret`), in order. */
  writes: { path: string; content: string }[] = []
  /** The command lines run before each `isolate`, in order. */
  isolatedAfter: string[][] = []
  /** False: E2B starts no sandbox. */
  available = true
  /** True: the sandbox does not take a secret (`writeSecret` answers false). */
  writeFails = false
  /** True: E2B does not confirm the sandbox is cut off the network. */
  isolateFails = false
  clone: Answer = { exitCode: 0, output: `${MAPPED_SHA}\n` }
  map: Answer = { exitCode: 0, output: 'main\n' }
  extract: Answer = { exitCode: 0, output: '' }
  /** What `MAP` left in the sandbox, gzipped. */
  graph: Uint8Array | null = gzipSync(GRAPH)
  /** What `EXTRACT` left in the sandbox, gzipped. */
  extracted: Uint8Array | null = gzipSync(JSON.stringify(EXTRACTED_MAP))

  /** The environment the clone got, when one ran. */
  get cloned(): Record<string, string> | undefined {
    return this.runs.find((run) => run.command === CLONE)?.envs
  }

  configured() {
    return true
  }

  async create(): Promise<OpenRepositorySandbox | null> {
    if (!this.available) return null
    return {
      sandboxId: 'sbx-map',
      run: async (command, envs) => {
        this.runs.push({ command, envs })
        if (command === CLONE) return this.clone
        if (command === MAP) return this.map
        if (command === EXTRACT) return this.extract
        return { exitCode: 1, output: '' }
      },
      readFile: async (path) => (path.endsWith(extractFile('')) ? this.extracted : this.graph),
      writeSecret: async (path, content) => {
        this.writes.push({ path, content })
        return !this.writeFails
      },
      isolate: async () => {
        this.isolatedAfter.push(this.runs.map((run) => run.command))
        return !this.isolateFails
      },
      rest: async () => 'resting' as const,
    }
  }

  async kill(sandboxId: string) {
    this.killed.push(sandboxId)
    return true
  }
}

/** Swaps the sandboxes for a fake; the returned function puts the real ones back. */
export function useFakeMapSandboxes(): { sandboxes: FakeMapSandboxes; restore: () => void } {
  const sandboxes = new FakeMapSandboxes()
  app.container.swap(RepositorySandbox, () => sandboxes)
  return { sandboxes, restore: () => app.container.restore(RepositorySandbox) }
}
