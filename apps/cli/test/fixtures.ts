import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hashManagedBlock, wrapManagedBlock } from '@coreloom-uml/catalog'
import type { Generation } from '../src/api.ts'
import type { Io } from '../src/io.ts'

export const API_KEY = 'clu_fixture-key'
/** The key with the `secrets` ability alone, which only the launch route takes. */
export const SECRETS_KEY = 'clu_fixture-secrets'
/** The key with the `github` ability alone, which only the agent token route takes. */
export const GITHUB_KEY = 'clu_fixture-github'

export function file(path: string, body: string) {
  const block = wrapManagedBlock(body)
  return {
    path,
    kind: 'generic' as const,
    content: `${block}\n`,
    blockHash: hashManagedBlock(block),
  }
}

/** A settings file: a JSON object, or a TOML block already in its `#` markers. */
export function settingsFile(path: string, content: string) {
  return {
    path,
    kind: 'settings' as const,
    content: `${content}\n`,
    blockHash: hashManagedBlock(content),
  }
}

/** A role file: its whole text, without block markers. */
export function roleFile(path: string, content: string) {
  return {
    path,
    kind: 'role' as const,
    content: `${content}\n`,
    blockHash: hashManagedBlock(content),
  }
}

export function generation(id: number, files: Generation['files']): Generation {
  return {
    id,
    agentConfigId: null,
    projectId: null,
    revision: id,
    catalogVersion: '0.2.0',
    files,
    recommendations: [{ target: 'generic', title: 'Nested rules', body: 'Use nested AGENTS.md.' }],
    skills: {
      compatible: [
        { name: 'tidy-tests', url: 'https://example.com/tidy-tests' },
        { name: 'not-a-link', url: 'javascript:alert(1)' },
      ],
      conflicting: [{ name: 'loose-tests', url: 'https://example.com/loose-tests' }],
      held: [],
      copies: null,
    },
    targets: ['claude-code'],
  }
}

/**
 * A fake API serving the latest generation of configuration 3, which sits in project 7: by its id
 * (`/agent-configs/3/…`) or by its project (`/projects/7/agent-config/…`).
 */
export class FixtureApi {
  current: Generation | null = null
  /** The approved copies `GET /skills/:slug/copy` serves, by slug. */
  copies: Record<string, unknown> = {}
  /** Answer every request with this status instead (401, 403, 302…). */
  status: number | null = null
  /** The tools `GET /agent-configs/3` lists, as the API serializes them. */
  tools: unknown[] = []
  /** What `GET /agent-configs` lists. */
  configs: unknown[] = [{ id: 3, name: 'Shop conventions', projects: [{ id: 7, name: 'Shop' }] }]
  /** The projects that share configuration 3: asked for by its id, it answers 409 with them. */
  sharedBy: { id: number; name: string }[] = []
  /** The project each generation of configuration 3 was made for; one left out is not found. */
  madeFor: Record<string, number | null> = {}
  /** What the launch route answers, by slug: a body, or a status with an error. */
  launches: Record<string, unknown> = {}
  /**
   * The answers of `POST /cli/logins/collect`, one per poll, the last one repeated; null for an
   * instance with no browser login (404).
   */
  logins: unknown[] | null = null
  /** The bodies the browser login was sent. */
  readonly loginBodies: unknown[] = []
  /** What `POST /github/agent-token` answers to the GitHub key. */
  agentToken: { status: number; body: unknown } = {
    status: 200,
    body: {
      token: 'ghu_fixture-token',
      expiresAt: '2030-01-01T00:00:00.000Z',
      repository: 'acme/shop',
    },
  }
  /** Takes `/mcp` requests, when set (the built-in server). */
  onMcp: ((request: IncomingMessage, response: ServerResponse) => void) | null = null
  readonly requests: { url: string; authorization: string | undefined }[] = []
  private server: Server | null = null
  url = ''

  async start() {
    this.server = createServer((request, response) => {
      this.requests.push({ url: request.url ?? '', authorization: request.headers.authorization })
      const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
        response.writeHead(status, { 'content-type': 'application/json', ...headers })
        response.end(JSON.stringify(body))
      }
      if (this.status) {
        return json(
          this.status,
          { error: { message: 'Refused' } },
          { location: 'https://elsewhere.test/' },
        )
      }
      if (request.url?.startsWith('/mcp') && this.onMcp) return this.onMcp(request, response)
      if (request.url?.startsWith('/cli/logins')) {
        if (!this.logins) return json(404, { error: { message: 'Not found' } })
        const logins = this.logins
        let raw = ''
        request.on('data', (chunk: Buffer) => {
          raw += chunk.toString('utf8')
        })
        request.on('end', () => {
          this.loginBodies.push(JSON.parse(raw))
          if (request.url === '/cli/logins') {
            return json(201, {
              deviceCode: 'device-secret',
              userCode: 'ABCD-EFGH',
              verificationUrl: 'https://uml.test/cli/login?code=ABCD-EFGH',
              interval: 0,
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            })
          }
          const [next] = logins.length > 1 ? logins.splice(0, 1) : logins
          json(200, next)
        })
        return
      }
      if (request.method === 'POST' && request.url === '/github/agent-token') {
        return request.headers.authorization === `Bearer ${GITHUB_KEY}`
          ? json(this.agentToken.status, this.agentToken.body)
          : json(401, { error: { message: 'Unauthorized' } })
      }
      const launch = /^\/agent-configs\/3\/generations\/\d+\/tools\/([a-z0-9-]+)\/launch$/.exec(
        request.url ?? '',
      )
      if (launch) {
        if (request.headers.authorization !== `Bearer ${SECRETS_KEY}`) {
          return json(403, {
            error: { message: 'This API token does not have the "secrets" ability.' },
          })
        }
        const found = this.launches[launch[1] ?? '']
        if (typeof found === 'number') return json(found, { error: { message: 'Unavailable' } })
        return found
          ? json(200, found)
          : json(404, { error: { message: 'This generation starts no server with this slug' } })
      }
      if (request.headers.authorization === `Bearer ${GITHUB_KEY}`) {
        return json(403, { error: { message: 'This API token does not have the "read" ability.' } })
      }
      if (request.url === '/agent-configs?perPage=1') {
        const known = request.headers.authorization === `Bearer ${API_KEY}`
        return json(known ? 200 : 401, { data: [] })
      }
      if (request.headers.authorization !== `Bearer ${API_KEY}`) {
        return json(401, { error: { message: 'Unauthorized' } })
      }
      const copy = /^\/skills\/([a-z0-9-]+)\/copy(?:\?version=\d+)?$/.exec(request.url ?? '')
      if (copy) {
        const found = this.copies[copy[1] ?? '']
        return found
          ? json(200, { copy: found })
          : json(404, { error: { message: 'No approved copy of this skill' } })
      }
      const list = (data: unknown[]) =>
        json(200, { data, meta: { page: 1, perPage: 100, total: data.length, lastPage: 1 } })
      if (request.url === '/agent-configs?perPage=100') return list(this.configs)
      if (request.url === '/agent-configs/3')
        return json(200, {
          config: { id: 3, tools: this.tools, projects: [{ id: 8, name: 'Blog' }] },
        })
      const made = /^\/agent-configs\/3\/generations\/(\d+)$/.exec(request.url ?? '')?.[1]
      if (made && made in this.madeFor)
        return json(200, {
          generation: {
            ...generation(Number(made), []),
            agentConfigId: 3,
            projectId: this.madeFor[made] ?? null,
          },
        })
      const known = [
        '/agent-configs/3/generations/latest',
        '/projects/7/agent-config/generations/latest',
        '/projects/8/agent-config/generations/latest',
      ]
      if (!known.includes(request.url ?? '')) {
        return json(404, { error: { message: 'Not found' } })
      }
      if (this.sharedBy.length > 0 && request.url === known[0]) {
        return json(409, {
          error: {
            message: 'Several projects follow these agent conventions.',
            reason: 'project_required',
            projects: this.sharedBy,
          },
        })
      }
      if (!this.current) return json(404, { error: { message: 'Generation not found' } })
      return json(200, { generation: this.current })
    })
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve))
    this.url = `http://127.0.0.1:${(this.server?.address() as AddressInfo).port}`
  }

  async stop() {
    await new Promise((resolve) => this.server?.close(resolve))
  }
}

/** An `Io` that records what is printed and answers questions from a list. */
export function recordingIo(
  options: {
    interactive?: boolean
    answers?: boolean[]
    stdin?: string
    /** What `select` and `text` answer, in order (`null`: cancelled). */
    picks?: (string | null)[]
  } = {},
) {
  const answers = [...(options.answers ?? [])]
  const picks = [...(options.picks ?? [])]
  const lines: string[] = []
  const questions: string[] = []
  const io: Io = {
    interactive: options.interactive ?? false,
    log: (message) => lines.push(message),
    warn: (message) => lines.push(message),
    async confirm(message) {
      questions.push(message)
      return answers.shift() ?? false
    },
    async select(message, choices) {
      questions.push(`${message} [${choices.map((choice) => choice.label).join(' | ')}]`)
      return picks.length > 0 ? (picks.shift() ?? null) : null
    },
    async text(message, defaultValue) {
      questions.push(message)
      return picks.length > 0 ? (picks.shift() ?? null) : (defaultValue ?? null)
    },
    secret: async () => options.stdin ?? '',
    readStdin: async () => options.stdin ?? '',
  }
  return { io, lines, questions, output: () => lines.join('\n') }
}

export async function tempDir() {
  const path = await mkdtemp(join(tmpdir(), 'coreloom-uml-cli-'))
  return { path, cleanup: () => rm(path, { recursive: true, force: true }) }
}
