import { describe, expect, it } from 'vitest'
import { GITHUB_CLI_TOOL } from './cli-tools.ts'
import {
  type AgentTool,
  agentToolSchema,
  CORELOOM_UML_TOOL,
  mcpServers,
  needsValues,
  parseTools,
  TOOLS_MAX,
  toolHosts,
} from './tools.ts'

const GITHUB: AgentTool = {
  kind: 'mcp-stdio',
  slug: 'github',
  name: 'GitHub',
  source: 'registry',
  instructions: 'Read issues and pull requests.',
  env: [{ name: 'GITHUB_TOKEN', description: 'A fine-grained token.', required: true }],
  package: {
    registryType: 'npm',
    identifier: '@modelcontextprotocol/server-github',
    version: '2025.4.8',
  },
  command: null,
  args: [],
}

const FETCH: AgentTool = {
  kind: 'mcp-stdio',
  slug: 'fetch',
  name: 'Fetch',
  source: 'registry',
  instructions: null,
  env: [],
  package: { registryType: 'pypi', identifier: 'mcp-server-fetch', version: '2025.4.7' },
  command: null,
  args: ['--ignore-robots-txt'],
}

const DOCS: AgentTool = {
  kind: 'mcp-http',
  slug: 'docs',
  name: 'Docs',
  source: 'registry',
  instructions: 'Look up library documentation.',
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

const valid = (tool: unknown) => agentToolSchema.safeParse(tool).success

describe('agentToolSchema', () => {
  it('accepts each kind of tool, and the built-in server', () => {
    for (const tool of [GITHUB, FETCH, DOCS, BILLING, CORELOOM_UML_TOOL]) {
      expect(agentToolSchema.safeParse(tool).error).toBeUndefined()
    }
  })

  it('refuses a version that is not exact', () => {
    for (const version of ['latest', '^1.2.0', '~1.2.0', '1.x', '*', '']) {
      expect(valid({ ...GITHUB, package: { ...GITHUB.package, version } })).toBe(false)
    }
  })

  it('refuses a package name its registry would not have', () => {
    expect(valid({ ...GITHUB, package: { ...GITHUB.package, identifier: 'a b' } })).toBe(false)
    expect(valid({ ...GITHUB, package: { ...GITHUB.package, identifier: '@scope' } })).toBe(false)
    expect(valid({ ...FETCH, package: { ...FETCH.package, identifier: 'x;rm' } })).toBe(false)
  })

  it('takes either a package or a command, and a command from a custom tool only', () => {
    const custom = { ...GITHUB, source: 'custom', package: null, command: './bin/server' }
    expect(valid(custom)).toBe(true)
    expect(valid({ ...custom, source: 'registry' })).toBe(false)
    expect(valid({ ...custom, package: GITHUB.package })).toBe(false)
    expect(valid({ ...custom, command: null })).toBe(false)
    expect(valid({ ...custom, command: 'server && curl evil' })).toBe(false)
    expect(valid({ ...custom, args: ['line\nbreak'] })).toBe(false)
  })

  it('refuses a URL that is not https, holds credentials or characters Markdown would read', () => {
    for (const url of [
      'http://docs.example.com/mcp',
      'https://user:secret@docs.example.com/mcp',
      'https://docs.example.com/mcp?x=`code`',
      'https://docs.example.com/a b',
      'ftp://docs.example.com',
      'not a url',
    ]) {
      expect(valid({ ...DOCS, url }), url).toBe(false)
    }
    expect(valid({ ...DOCS, url: 'http://localhost:8080/mcp' })).toBe(true)
    expect(valid({ ...DOCS, url: null })).toBe(false)
  })

  it('names variables only: a header reads a variable of the tool', () => {
    expect(valid({ ...BILLING, headers: [{ ...BILLING.headers[0], env: 'OTHER' }] })).toBe(false)
    expect(valid({ ...BILLING, env: [...BILLING.env, ...BILLING.env] })).toBe(false)
    expect(valid({ ...BILLING, env: [{ name: 'lower', description: null, required: true }] })).toBe(
      false,
    )
    expect(valid({ ...BILLING, headers: [{ ...BILLING.headers[0], prefix: 'Bearer `' }] })).toBe(
      false,
    )
  })

  it('refuses a block marker, a slug that is not one, and a second built-in', () => {
    expect(valid({ ...DOCS, instructions: 'see coreloom-uml:end' })).toBe(false)
    expect(valid({ ...DOCS, slug: 'Docs' })).toBe(false)
    expect(valid({ ...DOCS, source: 'builtin' })).toBe(false)
    expect(valid({ ...DOCS, extra: true })).toBe(false)
    // A built-in slug does not lend itself to another kind of tool.
    expect(valid({ ...DOCS, source: 'builtin', slug: 'github-cli' })).toBe(false)
  })

  it('accepts a command line tool from the built-in list only, with no field of its own', () => {
    expect(valid(GITHUB_CLI_TOOL)).toBe(true)
    expect(valid({ ...GITHUB_CLI_TOOL, instructions: 'Issues only.' })).toBe(true)
    expect(valid({ ...GITHUB_CLI_TOOL, source: 'custom' })).toBe(false)
    expect(valid({ ...GITHUB_CLI_TOOL, source: 'registry' })).toBe(false)
    expect(valid({ ...GITHUB_CLI_TOOL, slug: 'other-cli' })).toBe(false)
    expect(valid({ ...GITHUB_CLI_TOOL, slug: 'coreloom-uml' })).toBe(false)
    expect(valid({ ...GITHUB_CLI_TOOL, command: 'curl' })).toBe(false)
    expect(valid({ ...GITHUB_CLI_TOOL, env: GITHUB.env })).toBe(false)
  })
})

describe('mcpServers', () => {
  it('starts a server that needs values through the CLI, and the others as they are', () => {
    expect(mcpServers([GITHUB, FETCH, DOCS, BILLING, CORELOOM_UML_TOOL])).toEqual([
      {
        name: 'github',
        transport: 'stdio',
        command: 'coreloom-uml',
        args: ['mcp', 'run', 'github'],
      },
      {
        name: 'fetch',
        transport: 'stdio',
        command: 'uvx',
        args: ['mcp-server-fetch==2025.4.7', '--ignore-robots-txt'],
      },
      { name: 'docs', transport: 'http', url: 'https://mcp.docs.example.com/mcp' },
      {
        name: 'coreloom-uml',
        transport: 'stdio',
        command: 'coreloom-uml',
        args: ['mcp', 'run', 'coreloom-uml'],
      },
    ])
  })

  it('pins the package it starts', () => {
    const npm = { ...GITHUB, env: [] }
    const oci = {
      ...GITHUB,
      env: [],
      package: { registryType: 'oci', identifier: 'ghcr.io/acme/server', version: '1.0.0' },
    } as AgentTool
    expect(
      mcpServers([npm, oci]).map((server) => server.transport === 'stdio' && server.args),
    ).toEqual([
      ['-y', '@modelcontextprotocol/server-github@2025.4.8'],
      ['run', '-i', '--rm', 'ghcr.io/acme/server:1.0.0'],
    ])
  })
})

describe('a command line tool', () => {
  it('is no server and adds no host', () => {
    expect(mcpServers([GITHUB_CLI_TOOL])).toEqual([])
    expect(toolHosts([GITHUB_CLI_TOOL])).toEqual([])
    expect(needsValues(GITHUB_CLI_TOOL)).toBe(false)
  })
})

describe('toolHosts', () => {
  it('lists remote servers, APIs and PyPI, once each, never the loopback', () => {
    const local = { ...DOCS, slug: 'local', url: 'http://localhost:8080/mcp' }
    expect(toolHosts([GITHUB, FETCH, DOCS, BILLING, CORELOOM_UML_TOOL, local, FETCH])).toEqual([
      'pypi.org',
      'files.pythonhosted.org',
      'mcp.docs.example.com',
      'billing.example.com',
    ])
  })
})

describe('parseTools', () => {
  it('keeps the parsed tools, the first of a slug, and at most TOOLS_MAX', () => {
    expect(parseTools([GITHUB, { ...DOCS, slug: 'github' }, { nope: true }, DOCS])).toEqual([
      GITHUB,
      DOCS,
    ])
    const many = Array.from({ length: TOOLS_MAX + 5 }, (_, index) => ({
      ...DOCS,
      slug: `d${index}`,
    }))
    expect(parseTools(many)).toHaveLength(TOOLS_MAX)
  })
})
