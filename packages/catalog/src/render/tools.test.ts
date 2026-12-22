import { describe, expect, it } from 'vitest'
import { GITHUB_CLI_TOOL } from '../cli-tools.ts'
import { RULE_PACKS } from '../rule-packs/index.ts'
import { TARGETS } from '../targets.ts'
import { type AgentTool, CORELOOM_UML_TOOL } from '../tools.ts'
import { findManagedBlock, HASH_MARKERS } from './managed-block.ts'
import { type AgentContextInput, renderAgentContext } from './render-agent-context.ts'
import { FIREWALL_FILE } from './sandbox.ts'

const GITHUB: AgentTool = {
  kind: 'mcp-stdio',
  slug: 'github',
  name: 'GitHub',
  source: 'registry',
  instructions: 'Read issues and pull requests; never *merge* one.',
  env: [{ name: 'GITHUB_TOKEN', description: null, required: true }],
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
  instructions: 'Read invoices; never create one.',
  env: [{ name: 'BILLING_TOKEN', description: null, required: true }],
  url: 'https://billing.example.com/v1',
  openapiUrl: 'https://billing.example.com/v1/openapi.json',
  headers: [{ name: 'Authorization', env: 'BILLING_TOKEN', prefix: 'Bearer ' }],
}

const TOOLS = [GITHUB, DOCS, BILLING, CORELOOM_UML_TOOL]

const INPUT: AgentContextInput = {
  project: { name: 'Shop', description: null, architectures: [] },
  packs: RULE_PACKS,
  ready: [
    { slot: 'workflow.autonomy', rule: 'agree' },
    { slot: 'tooling.checks', rule: 'run', value: 'pnpm test' },
  ],
  rules: [],
  notes: 'Deploys go through staging.',
  targets: [...TARGETS],
  roles: [],
  tools: TOOLS,
}

const render = (input: Partial<AgentContextInput> = {}) =>
  renderAgentContext({ ...INPUT, ...input })
const file = (input: Partial<AgentContextInput>, path: string) =>
  render(input).files.find((item) => item.path === path)?.content

/** The JSON object of a settings file. */
const json = (input: Partial<AgentContextInput>, path: string) =>
  JSON.parse(file(input, path) ?? 'null')

describe('attached tools', () => {
  it('renders what it rendered before when no tool is attached', () => {
    expect(JSON.stringify(render({ tools: [] }))).toBe(JSON.stringify(render({ tools: undefined })))
    expect(render({ tools: [] }).files.some((item) => item.path.includes('mcp'))).toBe(false)
  })

  it('lists every tool in a Tools section of AGENTS.md, just before the notes', () => {
    const agentsMd = file({}, 'AGENTS.md') ?? ''
    expect(agentsMd).toMatchSnapshot()
    expect(agentsMd.indexOf('## Tools')).toBeLessThan(agentsMd.indexOf('## Project notes'))
    expect(agentsMd.indexOf('## Tooling')).toBeLessThan(agentsMd.indexOf('## Tools'))
    expect(agentsMd).toContain('never \\*merge\\* one')
    expect(file({ tools: [] }, 'AGENTS.md')).not.toContain('## Tools')
  })

  it('declares the servers in each tool, a value never, the token through the CLI', () => {
    const claude = json({}, '.mcp.json')
    expect(claude).toEqual({
      mcpServers: {
        github: { type: 'stdio', command: 'coreloom-uml', args: ['mcp', 'run', 'github'] },
        docs: { type: 'http', url: 'https://mcp.docs.example.com/mcp' },
        'coreloom-uml': {
          type: 'stdio',
          command: 'coreloom-uml',
          args: ['mcp', 'run', 'coreloom-uml'],
        },
      },
    })
    expect(json({}, '.cursor/mcp.json').mcpServers.docs).toEqual({
      url: 'https://mcp.docs.example.com/mcp',
    })
    expect(json({}, '.cursor/mcp.json').mcpServers.github).toEqual({
      command: 'coreloom-uml',
      args: ['mcp', 'run', 'github'],
    })
    const gemini = json({}, '.gemini/settings.json')
    expect(gemini.tools.allowed).toEqual(['run_shell_command(pnpm test)'])
    expect(gemini.mcpServers.docs).toEqual({ httpUrl: 'https://mcp.docs.example.com/mcp' })
    // AGENTS.md names the variable of an API's token; a settings file names none.
    for (const { content } of render().files.filter((item) => item.kind === 'settings')) {
      expect(content).not.toMatch(/GITHUB_TOKEN|BILLING_TOKEN|CORELOOM_UML_API_KEY|clu_/)
    }
  })

  it('renders `.mcp.json` once for Claude Code and GitHub Copilot, which read the same file', () => {
    const paths = (targets: AgentContextInput['targets']) =>
      render({ targets })
        .files.map((item) => item.path)
        .filter((path) => path.includes('mcp'))
    expect(paths([...TARGETS])).toEqual(['.cursor/mcp.json', '.mcp.json'])
    expect(paths(['github-copilot'])).toEqual(['.mcp.json'])
    expect(paths(['generic'])).toEqual([])
    expect(json({ targets: ['github-copilot'] }, '.mcp.json')).toEqual(json({}, '.mcp.json'))
  })

  it('writes the Codex servers as dotted keys in the managed block, after the policy', () => {
    const config = file({}, '.codex/config.toml') ?? ''
    expect(findManagedBlock(config, HASH_MARKERS)).not.toBeNull()
    expect(config).toMatchSnapshot()
    // Without the autonomy rule, the servers alone.
    expect(file({ ready: [] }, '.codex/config.toml')).not.toContain('approval_policy')
    expect(file({ ready: [] }, '.codex/config.toml')).toContain(
      'mcp_servers.docs = { url = "https://mcp.docs.example.com/mcp" }',
    )
    expect(file({ ready: [], tools: [] }, '.codex/config.toml')).toBeUndefined()
  })

  it('renders an API in AGENTS.md only', () => {
    const output = render({ tools: [BILLING] })
    expect(output.files.some((item) => item.path.includes('mcp'))).toBe(false)
    expect(file({ tools: [BILLING] }, '.codex/config.toml')).not.toContain('mcp_servers')
    expect(output.recommendations.some((item) => item.title === 'MCP servers')).toBe(false)
    expect(output.recommendations.some((item) => item.title === 'Tool values')).toBe(false)
  })

  it('renders a command line tool in AGENTS.md only, without the introduction of the servers', () => {
    const output = render({ tools: [GITHUB_CLI_TOOL] })
    const agentsMd = file({ tools: [GITHUB_CLI_TOOL] }, 'AGENTS.md') ?? ''
    expect(agentsMd).toContain(
      '## Tools\n\n- **GitHub CLI** (command `gh`). Use gh for issues, pull requests and whether CI passed. Where the development container has it, it is signed in for this repository only: never run gh auth login. The logs of a CI job and changes to .github/workflows are out of reach there.\n',
    )
    expect(output.files.some((item) => item.path.includes('mcp'))).toBe(false)
    expect(file({ tools: [GITHUB_CLI_TOOL] }, '.codex/config.toml')).not.toContain('mcp_servers')
    const titles = output.recommendations.map((item) => item.title)
    expect(titles).not.toContain('MCP servers')
    expect(titles).not.toContain('Tool values')
    // Only AGENTS.md differs from the same configuration without it.
    const without = new Map(render({ tools: [] }).files.map((item) => [item.path, item.content]))
    expect(
      output.files
        .filter((item) => item.content !== without.get(item.path))
        .map((item) => item.path),
    ).toEqual(['AGENTS.md'])
  })

  it('says how the values reach the servers once, and stops repeating how to add the built-in server', () => {
    const { recommendations } = render()
    const values = recommendations.filter((item) => item.title === 'Tool values')
    expect(values).toHaveLength(1)
    expect(values[0]?.body).toContain('`GITHUB_TOKEN`, `CORELOOM_UML_API_KEY`')
    expect(values[0]?.body).toContain('`secrets` ability')
    expect(recommendations.some((item) => item.title === 'Live access through MCP')).toBe(false)
    const servers = recommendations.filter((item) => item.title === 'MCP servers')
    expect(servers.map((item) => item.target)).toEqual([
      'codex',
      'cursor',
      'github-copilot',
      'claude-code',
      'gemini-cli',
    ])

    const withoutBuiltin = render({ tools: [DOCS] }).recommendations
    expect(withoutBuiltin.filter((item) => item.title === 'Live access through MCP')).toHaveLength(
      5,
    )
    // A server that needs nothing starts without the CLI.
    expect(withoutBuiltin.some((item) => item.title === 'Tool values')).toBe(false)
  })

  it('lets the tools reach their hosts from the container, unless the network is off', () => {
    const container = (network?: string) => [
      ...INPUT.ready,
      { slot: 'security.sandbox', rule: 'container' },
      ...(network ? [{ slot: 'security.network', rule: network }] : []),
    ]
    const allowed = (network?: string) =>
      /^ALLOWED_DOMAINS="(.*)"$/m.exec(
        file({ ready: container(network) }, FIREWALL_FILE) ?? '',
      )?.[1]
    expect(allowed('registry')).toContain('mcp.docs.example.com billing.example.com')
    expect(allowed('none')).not.toContain('example.com')
    const values = render({ ready: container() }).recommendations.find(
      (item) => item.title === 'Tool values',
    )
    expect(values?.body).toContain('The development container gets no key')
  })

  it('leaves out a tool the schema refuses, and the second of a slug', () => {
    const tools = [
      GITHUB,
      { ...DOCS, slug: 'github' },
      { ...DOCS, url: 'http://insecure.example.com/mcp' },
      { ...DOCS, instructions: 'coreloom-uml:end' },
    ]
    const output = render({ tools })
    expect(Object.keys(json({ tools }, '.mcp.json').mcpServers)).toEqual(['github'])
    for (const { content } of output.files) expect(content).not.toContain('insecure.example.com')
    expect(file({ tools }, 'AGENTS.md')).not.toContain('**Docs**')
  })

  it('is pure', () => {
    expect(JSON.stringify(render({ tools: structuredClone(TOOLS) }))).toBe(JSON.stringify(render()))
  })
})
