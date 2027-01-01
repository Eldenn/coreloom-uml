import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { type AgentTool, CORELOOM_UML_TOOL } from '@coreloom-uml/catalog'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ExitCode } from '../src/errors.ts'
import { MANIFEST_FILE } from '../src/manifest.ts'
import { sseEvents } from '../src/mcp-bridge.ts'
import { mcpRun } from '../src/mcp-run.ts'
import { setKey } from '../src/set-key.ts'
import { resolveApiKey, userConfigPath } from '../src/settings.ts'
import { API_KEY, FixtureApi, recordingIo, SECRETS_KEY, tempDir } from './fixtures.ts'

let api: FixtureApi
let dir: Awaited<ReturnType<typeof tempDir>>
let env: NodeJS.ProcessEnv

beforeEach(async () => {
  api = new FixtureApi()
  await api.start()
  dir = await tempDir()
  env = { XDG_CONFIG_HOME: join(dir.path, 'config'), PATH: process.env.PATH }
})

afterEach(async () => {
  await api.stop()
  await dir.cleanup()
})

/** A repository pulled from configuration 3, generation 1, of the fixture API. */
async function pulledRepository(manifest: Record<string, unknown> = {}) {
  const root = join(dir.path, 'repo')
  await mkdir(join(root, 'src', 'deep'), { recursive: true })
  await mkdir(join(root, '.coreloom'))
  await writeFile(
    join(root, MANIFEST_FILE),
    JSON.stringify({
      apiUrl: api.url,
      configId: 3,
      projectId: 7,
      generationId: 1,
      revision: 1,
      files: [],
      ...manifest,
    }),
  )
  return root
}

async function storeSecretsKey(apiUrl = api.url) {
  const { io } = recordingIo({ stdin: `${SECRETS_KEY}\n` })
  await setKey({ io, secrets: true, apiUrl, env })
}

const launchRequests = () => api.requests.filter((request) => request.url.endsWith('/launch'))

describe('config set-key --secrets', () => {
  it('stores the key apart, with the one API it is for, readable by its owner only', async () => {
    const recorder = recordingIo({ stdin: `${API_KEY}\n` })
    await setKey({ io: recorder.io, env })
    await storeSecretsKey()
    const path = userConfigPath(env)
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({
      apiKey: API_KEY,
      secretsKey: SECRETS_KEY,
      secretsApiUrl: api.url,
    })
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    // The other commands never take it.
    expect(await resolveApiKey(env)).toBe(API_KEY)
  })

  it('takes the API from the manifest, and refuses one reached in plain HTTP', async () => {
    const root = await pulledRepository()
    const recorder = recordingIo({ stdin: SECRETS_KEY })
    await setKey({ io: recorder.io, secrets: true, cwd: join(root, 'src'), env })
    expect(recorder.output()).toContain(`with ${api.url} only`)

    await expect(
      setKey({
        io: recordingIo({ stdin: SECRETS_KEY }).io,
        secrets: true,
        apiUrl: 'http://coreloom.example.com',
        env,
      }),
    ).rejects.toThrow(/only read over HTTPS/)
    await expect(
      setKey({ io: recordingIo({ stdin: SECRETS_KEY }).io, apiUrl: api.url, env }),
    ).rejects.toThrow(/only read with --secrets/)
  })
})

describe('mcp run', () => {
  const node = (script: string, extra: Partial<AgentTool> = {}): AgentTool =>
    ({
      kind: 'mcp-stdio',
      slug: 'local',
      name: 'Local',
      source: 'custom',
      instructions: null,
      env: [
        { name: 'LOCAL_TOKEN', description: null, required: true },
        { name: 'LOCAL_OPTIONAL', description: null, required: false },
      ],
      package: null,
      command: 'node',
      args: [script],
      ...extra,
    }) as AgentTool

  it('starts a local server with its values in its own environment only, from a subfolder', async () => {
    const root = await pulledRepository()
    await storeSecretsKey()
    const script = join(dir.path, 'server.mjs')
    const out = join(dir.path, 'seen.json')
    await writeFile(
      script,
      `import { writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(out)}, JSON.stringify({ token: process.env.LOCAL_TOKEN, optional: process.env.LOCAL_OPTIONAL ?? null, path: Boolean(process.env.PATH) }))
process.exit(7)
`,
    )
    api.launches.local = { tool: node(script), values: { LOCAL_TOKEN: 'tok-123' }, missing: [] }

    const recorder = recordingIo()
    const code = await mcpRun({
      cwd: join(root, 'src', 'deep'),
      slug: 'local',
      io: recorder.io,
      env,
    })

    expect(code).toBe(7)
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({
      token: 'tok-123',
      optional: null,
      path: true,
    })
    expect(env.LOCAL_TOKEN).toBeUndefined()
    expect(recorder.output()).not.toContain('tok-123')
    expect(launchRequests()).toEqual([
      {
        url: '/agent-configs/3/generations/1/tools/local/launch',
        authorization: `Bearer ${SECRETS_KEY}`,
      },
    ])
  })

  it('starts nothing while a required value is missing', async () => {
    const root = await pulledRepository()
    await storeSecretsKey()
    api.launches.local = { tool: node('x.mjs'), values: {}, missing: ['LOCAL_TOKEN'] }
    await expect(mcpRun({ cwd: root, slug: 'local', io: recordingIo().io, env })).rejects.toThrow(
      /local does not start: LOCAL_TOKEN has no value/,
    )
  })

  it('says which program is missing', async () => {
    const root = await pulledRepository()
    await storeSecretsKey()
    api.launches.local = {
      tool: node('x.mjs', { command: 'surely-not-installed-anywhere' } as Partial<AgentTool>),
      values: { LOCAL_TOKEN: 'v' },
      missing: [],
    }
    await expect(mcpRun({ cwd: root, slug: 'local', io: recordingIo().io, env })).rejects.toThrow(
      /surely-not-installed-anywhere was not found/,
    )
  })

  it('never takes the key from the environment, nor sends it to another API', async () => {
    const root = await pulledRepository()
    const withEnvKey = { ...env, CORELOOM_UML_API_KEY: SECRETS_KEY }
    await expect(
      mcpRun({ cwd: root, slug: 'local', io: recordingIo().io, env: withEnvKey }),
    ).rejects.toThrow(/No secrets key/)

    await storeSecretsKey('https://other.example.com')
    await expect(mcpRun({ cwd: root, slug: 'local', io: recordingIo().io, env })).rejects.toThrow(
      /the key is not sent elsewhere/,
    )
    expect(launchRequests()).toEqual([])
  })

  it('needs a manifest that names the conventions', async () => {
    await storeSecretsKey()
    await expect(
      mcpRun({ cwd: dir.path, slug: 'local', io: recordingIo().io, env }),
    ).rejects.toThrow(/No \.coreloom\/uml\.json/)
    const root = await pulledRepository({ configId: undefined, projectId: 7 })
    await expect(mcpRun({ cwd: root, slug: 'local', io: recordingIo().io, env })).rejects.toThrow(
      /names a project/,
    )
    await expect(mcpRun({ cwd: root, slug: '../x', io: recordingIo().io, env })).rejects.toThrow(
      /Invalid tool/,
    )
  })

  it('reports a refused key, a detached tool and an unreachable API', async () => {
    const root = await pulledRepository()
    await storeSecretsKey()
    await expect(mcpRun({ cwd: root, slug: 'gone', io: recordingIo().io, env })).rejects.toThrow(
      /starts no server with this slug/,
    )
    api.launches.sealed = 503
    await expect(mcpRun({ cwd: root, slug: 'sealed', io: recordingIo().io, env })).rejects.toThrow(
      /cannot open them/,
    )
    await api.stop()
    await expect(mcpRun({ cwd: root, slug: 'local', io: recordingIo().io, env })).rejects.toThrow(
      /Could not reach/,
    )
    await api.start()
  })
})

/** A remote MCP server speaking Streamable HTTP, recording what it receives. */
class FakeMcpServer {
  readonly received: { method: string; headers: IncomingMessage['headers']; body: unknown }[] = []
  getCount = 0
  private server: Server | null = null
  url = ''

  handle = (request: IncomingMessage, response: import('node:http').ServerResponse) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      const body = text ? JSON.parse(text) : null
      this.received.push({ method: request.method ?? '', headers: request.headers, body })
      if (request.method === 'GET') {
        this.getCount += 1
        if (this.getCount > 1) {
          response.writeHead(405).end()
          return
        }
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        response.end(
          'id: 1\ndata: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n',
        )
        return
      }
      if (request.method === 'DELETE') {
        response.writeHead(200).end()
        return
      }
      if (body.method === 'initialize') {
        response.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'sess-1' })
        response.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'f' } },
          }),
        )
        return
      }
      if (body.id === undefined) {
        response.writeHead(202).end()
        return
      }
      if (body.method === 'tools/fail') {
        response.writeHead(500).end()
        return
      }
      // An answer as an event stream, a notification first, split across writes.
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(': keep-alive\r\n\r\nevent: message\r\ndata: {"jsonrpc":"2.0",')
      response.write('"method":"notifications/progress"}\r\n\r\n')
      response.end(
        `data: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: [] } })}\n\n`,
      )
    })
  }

  async start() {
    this.server = createServer(this.handle)
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve))
    this.url = `http://127.0.0.1:${(this.server?.address() as AddressInfo).port}/mcp`
  }

  async stop() {
    await new Promise((resolve) => this.server?.close(resolve))
  }
}

const messages = [
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 2, method: 'tools/list' },
]

async function bridge(root: string, slug: string, lines: unknown[]) {
  const output = new PassThrough()
  const chunks: string[] = []
  output.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')))
  const recorder = recordingIo()
  // Lines arrive one by one, as a coding tool sends them, with a pause for the GET stream: long
  // enough for its notifications to arrive on a busy CI runner before the last line ends the run.
  const input = Readable.from(
    (async function* () {
      for (const line of lines) {
        yield `${JSON.stringify(line)}\n`
        await new Promise((resolve) => setTimeout(resolve, 150))
      }
    })(),
  )
  const code = await mcpRun({ cwd: root, slug, io: recorder.io, env, input, output })
  const written = chunks
    .join('')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line))
  return { code, written, logs: recorder.output() }
}

describe('mcp run, remote server', () => {
  let remote: FakeMcpServer
  beforeEach(async () => {
    remote = new FakeMcpServer()
    await remote.start()
  })
  afterEach(async () => {
    await remote.stop()
  })

  const docs = (): AgentTool => ({
    kind: 'mcp-http',
    slug: 'docs',
    name: 'Docs',
    source: 'registry',
    instructions: null,
    env: [{ name: 'DOCS_TOKEN', description: null, required: true }],
    url: remote.url,
    headers: [{ name: 'Authorization', env: 'DOCS_TOKEN', prefix: 'Bearer ' }],
  })

  it('bridges standard input and output to the server, adding the headers', async () => {
    const root = await pulledRepository()
    await storeSecretsKey()
    api.launches.docs = { tool: docs(), values: { DOCS_TOKEN: 'tok-docs' }, missing: [] }

    const { code, written, logs } = await bridge(root, 'docs', [
      ...messages,
      { jsonrpc: '2.0', id: 3, method: 'tools/fail' },
    ])

    expect(code).toBe(ExitCode.Ok)
    expect(written).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 1,
          result: expect.objectContaining({ protocolVersion: '2025-06-18' }),
        }),
        { jsonrpc: '2.0', method: 'notifications/tools/list_changed' },
        { jsonrpc: '2.0', method: 'notifications/progress' },
        { jsonrpc: '2.0', id: 2, result: { tools: [] } },
        { jsonrpc: '2.0', id: 3, error: { code: -32000, message: 'The MCP server answered 500.' } },
      ]),
    )
    expect(written).toHaveLength(5)
    expect(logs).toContain('docs: The MCP server answered 500.')
    expect(logs).not.toContain('tok-docs')

    const [initialize, ...rest] = remote.received
    expect(initialize?.headers.authorization).toBe('Bearer tok-docs')
    expect(initialize?.headers['mcp-session-id']).toBeUndefined()
    for (const request of rest) {
      expect(request.headers.authorization).toBe('Bearer tok-docs')
      expect(request.headers['mcp-session-id']).toBe('sess-1')
      expect(request.headers['mcp-protocol-version']).toBe('2025-06-18')
    }
    expect(remote.received.map((request) => request.method)).toContain('GET')
    expect(remote.received.at(-1)?.method).toBe('DELETE')
  })

  it("reaches the built-in server at the instance's own API", async () => {
    const root = await pulledRepository()
    await storeSecretsKey()
    api.onMcp = remote.handle
    api.launches['coreloom-uml'] = {
      tool: CORELOOM_UML_TOOL,
      values: { CORELOOM_UML_API_KEY: 'clu_read' },
      missing: [],
    }
    const { written } = await bridge(root, 'coreloom-uml', messages.slice(0, 1))
    expect(written).toEqual([expect.objectContaining({ id: 1 })])
    expect(remote.received[0]?.headers.authorization).toBe('Bearer clu_read')
  })

  it('does not follow a redirect, which would carry the headers elsewhere', async () => {
    const root = await pulledRepository()
    await storeSecretsKey()
    api.onMcp = (_request, response) => {
      response.writeHead(307, { location: remote.url }).end()
    }
    api.launches['coreloom-uml'] = {
      tool: CORELOOM_UML_TOOL,
      values: { CORELOOM_UML_API_KEY: 'clu_read' },
      missing: [],
    }
    const { written } = await bridge(root, 'coreloom-uml', messages.slice(0, 1))
    expect(written).toEqual([
      expect.objectContaining({ id: 1, error: expect.objectContaining({ code: -32000 }) }),
    ])
    expect(remote.received).toEqual([])
  })
})

describe('sseEvents', () => {
  it('reads events split anywhere, with any line ending, ignoring comments', async () => {
    const text = ': hi\r\nid: 4\r\ndata: a\r\ndata: b\r\n\r\nevent: other\ndata: c\n\ndata: tail'
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const bytes = new TextEncoder().encode(text)
        for (let index = 0; index < bytes.length; index += 3) {
          controller.enqueue(bytes.slice(index, index + 3))
        }
        controller.close()
      },
    })
    const events = []
    for await (const event of sseEvents(body)) events.push(event)
    expect(events).toEqual([
      { event: 'message', data: 'a\nb', id: '4' },
      { event: 'other', data: 'c', id: '4' },
      { event: 'message', data: 'tail', id: '4' },
    ])
  })
})
