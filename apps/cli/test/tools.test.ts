import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type AgentTool,
  CORELOOM_UML_TOOL,
  GITHUB_CLI_TOOL,
  RULE_PACKS,
  renderAgentContext,
} from '@coreloom-uml/catalog'
import { parse } from 'smol-toml'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readManifest } from '../src/manifest.ts'
import { pull } from '../src/pull.ts'
import { setKey } from '../src/set-key.ts'
import { status } from '../src/status.ts'
import {
  API_KEY,
  FixtureApi,
  file,
  generation,
  recordingIo,
  SECRETS_KEY,
  tempDir,
} from './fixtures.ts'

let api: FixtureApi
let dir: Awaited<ReturnType<typeof tempDir>>
let env: NodeJS.ProcessEnv

beforeEach(async () => {
  api = new FixtureApi()
  await api.start()
  dir = await tempDir()
  env = { CORELOOM_UML_API_KEY: API_KEY, XDG_CONFIG_HOME: join(dir.path, 'config') }
})

afterEach(async () => {
  await api.stop()
  await dir.cleanup()
})

const GITHUB: AgentTool = {
  kind: 'mcp-stdio',
  slug: 'github',
  name: 'GitHub',
  source: 'registry',
  instructions: null,
  env: [
    { name: 'GITHUB_TOKEN', description: null, required: true },
    { name: 'GITHUB_HOST', description: null, required: false },
  ],
  package: {
    registryType: 'npm',
    identifier: '@modelcontextprotocol/server-github',
    version: '2025.4.8',
  },
  command: null,
  args: [],
}

const DOCS: AgentTool = {
  kind: 'mcp-http',
  slug: 'docs',
  name: 'Docs',
  source: 'registry',
  instructions: null,
  env: [],
  url: 'https://mcp.docs.example.com/mcp',
  headers: [],
}

const BILLING: AgentTool = {
  kind: 'api',
  slug: 'billing',
  name: 'Billing API',
  source: 'custom',
  instructions: null,
  env: [
    { name: 'BILLING_TOKEN', description: null, required: true },
    { name: 'BILLING_ACCOUNT', description: null, required: false },
  ],
  url: 'https://billing.example.com/v1',
  openapiUrl: null,
  headers: [{ name: 'Authorization', env: 'BILLING_TOKEN', prefix: 'Bearer ' }],
}

/** A tool as `GET /agent-configs/:id` lists it, with the names of the values it holds. */
const listed = (tool: AgentTool, values: string[] = []) => ({
  ...tool,
  id: 1,
  registry: null,
  values: values.map((name) => ({ name, hint: '…abcd', updatedAt: '2026-12-06T00:00:00Z' })),
  createdAt: '2026-12-06T00:00:00Z',
  updatedAt: '2026-12-06T00:00:00Z',
})

describe('status and the tools', () => {
  it('lists what each tool lacks, names only, and adds what the APIs read to .env.example', async () => {
    api.current = generation(1, [file('AGENTS.md', 'a')])
    await pull({
      cwd: dir.path,
      io: recordingIo().io,
      env,
      apiUrl: api.url,
      config: '3',
      yes: true,
    })
    api.tools = [
      listed(GITHUB),
      listed(DOCS),
      listed(CORELOOM_UML_TOOL, ['CORELOOM_UML_API_KEY']),
      listed(BILLING),
    ]
    await writeFile(join(dir.path, '.env.example'), 'DATABASE_URL=\n# BILLING_ACCOUNT=\n')

    const recorder = recordingIo()
    await status({
      cwd: dir.path,
      io: recorder.io,
      env: { ...env, BILLING_TOKEN: 'set' },
      envExample: true,
    })
    const output = recorder.output()
    expect(output).toMatch(/no value\s+github: GITHUB_TOKEN\n/)
    expect(output).toMatch(/ready\s+docs\n/)
    expect(output).toMatch(/ready\s+coreloom-uml\n/)
    expect(output).toMatch(/not in env\s+billing \(API\): BILLING_ACCOUNT\n/)
    expect(output).toContain('No secrets key')
    expect(output).toContain('Added to .env.example: BILLING_TOKEN.')
    expect(await readFile(join(dir.path, '.env.example'), 'utf8')).toBe(
      'DATABASE_URL=\n# BILLING_ACCOUNT=\n\n# Billing API (billing), read by the agent: never commit a value.\nBILLING_TOKEN=\n',
    )
    // The servers' values are never in the environment, so never in .env.example.
    expect(output).not.toContain('GITHUB_TOKEN=')

    // Run again: nothing to add, and a stored secrets key is noticed.
    await setKey({
      io: recordingIo({ stdin: SECRETS_KEY }).io,
      secrets: true,
      apiUrl: api.url,
      env,
    })
    const again = recordingIo()
    await status({ cwd: dir.path, io: again.io, env, envExample: true })
    expect(again.output()).toContain('.env.example already lists every variable the APIs read.')
    expect(again.output()).not.toContain('No secrets key')
  })

  it('lists a command line tool as one: no server, no value, no variable to add', async () => {
    api.current = generation(1, [file('AGENTS.md', 'a')])
    await pull({
      cwd: dir.path,
      io: recordingIo().io,
      env,
      apiUrl: api.url,
      config: '3',
      yes: true,
    })
    api.tools = [listed(GITHUB_CLI_TOOL)]
    const recorder = recordingIo()
    await status({ cwd: dir.path, io: recorder.io, env, envExample: true })
    const output = recorder.output()
    expect(output).toMatch(/command\s+github-cli\n/)
    expect(output).not.toMatch(/ready\s+github-cli/)
    expect(output).not.toContain('No secrets key')
    expect(output).toContain('No API reads a variable')
  })

  it('says nothing about tools when there are none', async () => {
    api.current = generation(1, [file('AGENTS.md', 'a')])
    await pull({
      cwd: dir.path,
      io: recordingIo().io,
      env,
      apiUrl: api.url,
      config: '3',
      yes: true,
    })
    const recorder = recordingIo()
    await status({ cwd: dir.path, io: recorder.io, env })
    expect(recorder.output()).not.toContain('Tools:')
  })
})

describe('pull', () => {
  it('names the conventions in the manifest once pulled by their project', async () => {
    api.current = { ...generation(1, [file('AGENTS.md', 'a')]), agentConfigId: 3 }
    await pull({
      cwd: dir.path,
      io: recordingIo().io,
      env,
      apiUrl: api.url,
      project: '7',
      yes: true,
    })
    const manifest = await readManifest(dir.path)
    expect(manifest).toMatchObject({ configId: 3, projectId: 7 })
  })
})

describe('Codex', () => {
  it('reads the servers pulled into .codex/config.toml, next to tables of its own', async () => {
    const rendered = renderAgentContext({
      project: { name: 'Shop', description: null, architectures: [] },
      packs: RULE_PACKS,
      ready: [],
      rules: [],
      notes: null,
      targets: ['codex'],
      roles: [],
      tools: [GITHUB, DOCS, BILLING, CORELOOM_UML_TOOL],
    })
    const config = rendered.files.find((item) => item.path === '.codex/config.toml')
    expect(config).toBeDefined()
    api.current = generation(1, config ? [config] : [])
    const path = join(dir.path, '.codex', 'config.toml')
    await mkdir(join(dir.path, '.codex'))
    await writeFile(
      path,
      'model = "gpt-5"\n\n[mcp_servers.mine]\ncommand = "my-server"\n\n[profiles.fast]\nmodel = "o4-mini"\n',
    )

    await pull({
      cwd: dir.path,
      io: recordingIo().io,
      env,
      apiUrl: api.url,
      config: '3',
      yes: true,
    })

    // What Codex reads: TOML 1.0, where the dotted keys at the top and the tables below build one
    // `mcp_servers` table.
    const parsed = parse(await readFile(path, 'utf8')) as {
      model: string
      mcp_servers: Record<string, { command?: string; args?: string[]; url?: string }>
      profiles: Record<string, unknown>
    }
    expect(parsed.mcp_servers).toEqual({
      github: { command: 'coreloom-uml', args: ['mcp', 'run', 'github'] },
      docs: { url: 'https://mcp.docs.example.com/mcp' },
      'coreloom-uml': { command: 'coreloom-uml', args: ['mcp', 'run', 'coreloom-uml'] },
      mine: { command: 'my-server' },
    })
    expect(parsed.model).toBe('gpt-5')
    expect(parsed.profiles).toEqual({ fast: { model: 'o4-mini' } })
  })
})
