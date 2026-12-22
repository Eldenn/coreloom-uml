import { describe, expect, it } from 'vitest'
import { GITHUB_CLI_TOOL } from '../cli-tools.ts'
import { type AgentContextInput, renderAgentContext } from '../render/render-agent-context.ts'
import { RULE_PACKS } from '../rule-packs/index.ts'
import { TARGETS } from '../targets.ts'
import { type AgentTool, CORELOOM_UML_TOOL } from '../tools.ts'
import { type Role, roleSchema } from './role.ts'
import { deniedTools, roleToolMatrix, roleTools } from './tools.ts'

const GITHUB: AgentTool = {
  kind: 'mcp-stdio',
  slug: 'github',
  name: 'GitHub',
  source: 'registry',
  instructions: null,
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
  instructions: null,
  env: [{ name: 'BILLING_TOKEN', description: null, required: true }],
  url: 'https://billing.example.com/v1',
  openapiUrl: null,
  headers: [{ name: 'Authorization', env: 'BILLING_TOKEN', prefix: 'Bearer ' }],
}

const TOOLS = [GITHUB, DOCS, BILLING, CORELOOM_UML_TOOL]

const role = (fields: Partial<Role> = {}): Role => ({
  slug: 'implementer',
  name: 'Implementer',
  description: 'Implements a change.',
  mission: 'Implement the change.',
  rights: ['read', 'write', 'run-checks', 'shell', 'commit', 'network'],
  scope: [],
  forbidden: [],
  done: { commands: ['pnpm test'], text: null },
  escalation: null,
  source: null,
  tools: null,
  ...fields,
})

const slugs = (tools: readonly AgentTool[]) => tools.map((tool) => tool.slug)

describe('roleSchema and tools', () => {
  it('reads a role stored before tools existed as one that uses them all', () => {
    const { tools: _, ...stored } = role()
    expect(roleSchema.parse(stored).tools).toBeNull()
  })

  it('refuses a tool listed twice and a slug that is no tool slug', () => {
    expect(roleSchema.safeParse(role({ tools: ['github', 'github'] })).success).toBe(false)
    expect(roleSchema.safeParse(role({ tools: ['Not a slug'] })).success).toBe(false)
    expect(roleSchema.safeParse(role({ tools: [] })).success).toBe(true)
  })
})

describe('roleTools', () => {
  it('gives every tool to a role that lists none, in the configuration order', () => {
    expect(slugs(roleTools(role(), TOOLS))).toEqual(['github', 'docs', 'billing', 'coreloom-uml'])
    expect(deniedTools(role(), TOOLS)).toEqual([])
  })

  it('keeps only the tools listed, and ignores a slug no tool has', () => {
    const listed = role({ tools: ['billing', 'gone', 'github'] })
    expect(slugs(roleTools(listed, TOOLS))).toEqual(['github', 'billing'])
    expect(slugs(deniedTools(listed, TOOLS))).toEqual(['docs', 'coreloom-uml'])
    expect(roleTools(role({ tools: [] }), TOOLS)).toEqual([])
  })

  it('gives no remote server and no API to a role without network, even listed', () => {
    const offline = role({ rights: ['read', 'write', 'run-checks'] })
    expect(slugs(roleTools(offline, TOOLS))).toEqual(['github'])
    expect(slugs(roleTools({ ...offline, tools: ['docs', 'github'] }, TOOLS))).toEqual(['github'])
  })

  it('reads each tool as granted, enforced or an instruction', () => {
    expect(roleToolMatrix(role({ tools: ['github'] }), TOOLS, ['docs'])).toEqual([
      { slug: 'github', status: 'granted' },
      { slug: 'docs', status: 'enforced' },
      { slug: 'billing', status: 'instruction' },
      { slug: 'coreloom-uml', status: 'instruction' },
    ])
  })
})

const INPUT: AgentContextInput = {
  project: { name: 'Shop', description: null, architectures: [] },
  packs: RULE_PACKS,
  ready: [{ slot: 'tooling.checks', rule: 'run', value: 'pnpm test' }],
  rules: [],
  notes: null,
  targets: [...TARGETS],
  roles: [],
  tools: TOOLS,
}

const render = (roles: Role[], tools: AgentTool[] = TOOLS) =>
  renderAgentContext({ ...INPUT, roles, tools })
const content = (output: ReturnType<typeof render>, path: string) =>
  output.files.find((file) => file.path === path)?.content ?? ''

/** The `tools:` line of a Claude Code agent file. */
const claudeTools = (output: ReturnType<typeof render>, slug: string) =>
  /^tools: (.*)$/m.exec(content(output, `.claude/agents/${slug}.md`))?.[1]?.split(', ')

describe('tools of a role, per target', () => {
  it('lets a Claude Code role use the servers of its tools, and only those', () => {
    const output = render([role(), role({ slug: 'narrow', tools: ['github'] })])
    expect(claudeTools(output, 'implementer')).toEqual(
      expect.arrayContaining(['mcp__github__*', 'mcp__docs__*', 'mcp__coreloom-uml__*']),
    )
    const narrow = claudeTools(output, 'narrow') ?? []
    expect(narrow.filter((tool) => tool.startsWith('mcp__'))).toEqual(['mcp__github__*'])
    // An API is no server: `WebFetch` or a command calls it.
    expect(narrow.join()).not.toContain('billing')
  })

  it('enforces the denied tools in Claude Code only for a role without commands', () => {
    const reader = role({ slug: 'reader', rights: ['read'], tools: ['github'] })
    const writer = role({ slug: 'writer', tools: ['github'] })
    const output = render([reader, writer])
    const statuses = (slug: string) =>
      output.roles.find((item) => item.slug === slug && item.target === 'claude-code')?.tools
    expect(statuses('reader')).toEqual([
      { slug: 'github', status: 'granted' },
      { slug: 'docs', status: 'enforced' },
      { slug: 'billing', status: 'enforced' },
      { slug: 'coreloom-uml', status: 'enforced' },
    ])
    expect(statuses('writer')?.map((item) => item.status)).toEqual([
      'granted',
      'instruction',
      'instruction',
      'instruction',
    ])
    // What is enforced is not repeated; what is not is written in the role.
    expect(content(output, '.claude/agents/reader.md')).not.toContain('You must not use')
    expect(content(output, '.claude/agents/writer.md')).toContain(
      'You must not use **Docs** (MCP server `docs`).',
    )
    expect(content(output, '.claude/agents/writer.md')).toContain(
      'You must not call **Billing API** (HTTP API at <https://billing.example.com/v1>).',
    )
  })

  it('keeps a denied API an instruction in Claude Code for a role that fetches', () => {
    const fetcher = role({ slug: 'fetcher', rights: ['read', 'network'], tools: ['docs'] })
    const output = render([fetcher])
    expect(
      output.roles.find((item) => item.target === 'claude-code')?.tools.map((item) => item.status),
    ).toEqual(['enforced', 'granted', 'instruction', 'enforced'])
  })

  it('never enforces a denied command line tool: the role is told instead', () => {
    const tools = [DOCS, GITHUB_CLI_TOOL]
    const reader = role({ slug: 'reader', rights: ['read'], tools: ['docs'] })
    const writer = role({ slug: 'writer', tools: ['docs'] })
    const output = render([reader, writer], tools)
    const statuses = output.roles.map(
      (item) => item.tools.find((tool) => tool.slug === 'github-cli')?.status,
    )
    expect(new Set(statuses)).toEqual(new Set(['instruction']))
    for (const slug of ['reader', 'writer']) {
      expect(content(output, `.claude/agents/${slug}.md`)).toContain(
        'You must not use **GitHub CLI** (command `gh`).',
      )
    }
  })

  it('does not take a command line tool for a remote one', () => {
    const offline = role({ rights: ['read', 'write', 'run-checks', 'shell'] })
    expect(slugs(roleTools(offline, [DOCS, GITHUB_CLI_TOOL]))).toEqual(['github-cli'])
  })

  it('turns off the denied servers when Codex starts as the role, as instructions', () => {
    const output = render([role({ tools: ['docs'] })])
    const codex = output.roles.find((item) => item.target === 'codex')
    expect(codex?.launch).toContain(
      ' -c mcp_servers.github.enabled=false -c mcp_servers.coreloom-uml.enabled=false ',
    )
    expect(codex?.tools.map((item) => item.status)).toEqual([
      'instruction',
      'granted',
      'instruction',
      'instruction',
    ])
    expect(content(output, '.codex/agents/implementer.toml')).toContain(
      'You must not use **GitHub** (MCP server `github`).',
    )
  })

  it('writes the denied tools in the plain role file', () => {
    const output = render([role({ rights: ['read', 'run-checks'] })])
    const plain = content(output, '.agents/roles/implementer.md')
    expect(plain).toContain('You must not use **Docs** (MCP server `docs`).')
    expect(plain).not.toContain('**GitHub**')
  })

  it('renders a role as before when no tool is attached', () => {
    const output = render([role({ tools: ['github'] })], [])
    expect(output.roles.every((item) => item.tools.length === 0)).toBe(true)
    expect(content(output, '.claude/agents/implementer.md')).not.toContain('mcp__')
    expect(output.roles.find((item) => item.target === 'codex')?.launch).not.toContain(
      'mcp_servers',
    )
  })

  it('renders a role file for each kind of choice', () => {
    const output = render([
      role(),
      role({ slug: 'narrow', tools: ['github'] }),
      role({ slug: 'reader', rights: ['read'], tools: [] }),
    ])
    expect({
      files: output.files.filter((file) => file.kind === 'role').map((file) => file.content),
      launches: output.roles.map((item) => item.launch),
    }).toMatchSnapshot()
  })
})
