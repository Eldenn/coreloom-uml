import { describe, expect, it } from 'vitest'

import {
  type AgentToolItem,
  builtinTools,
  formatHeaders,
  type FrozenTool,
  mergeEnv,
  missingValues,
  parseHeaders,
  toolFiles,
  toolLocation,
  toolSlug,
} from '@/lib/agent-tool-fields'

const GITHUB: FrozenTool = {
  kind: 'mcp-stdio',
  slug: 'github',
  name: 'GitHub',
  source: 'registry',
  instructions: null,
  env: [{ name: 'GITHUB_TOKEN', description: null, required: true }],
  package: { registryType: 'npm', identifier: '@acme/github-mcp', version: '1.2.0' },
  command: null,
  args: ['--read-only'],
}

const BILLING: FrozenTool = {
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

const GITHUB_CLI: FrozenTool = {
  kind: 'cli',
  slug: 'github-cli',
  name: 'GitHub CLI',
  source: 'builtin',
  instructions: null,
  env: [],
}

describe('parseHeaders', () => {
  it('reads a header per line, its prefix and its variable', () => {
    expect(parseHeaders('Authorization: Bearer $API_TOKEN\n\nX-Key:$KEY')).toEqual({
      headers: [
        { name: 'Authorization', prefix: 'Bearer ', env: 'API_TOKEN' },
        { name: 'X-Key', prefix: '', env: 'KEY' },
      ],
      invalid: [],
    })
  })

  it('refuses a value typed in clear, a lower case variable and a header without a name', () => {
    expect(parseHeaders('Authorization: Bearer abc\nX-Key: $key\n: $TOKEN').invalid).toEqual([
      'Authorization: Bearer abc',
      'X-Key: $key',
      ': $TOKEN',
    ])
  })

  it('writes back what it reads', () => {
    const text = 'Authorization: Bearer $API_TOKEN\nX-Key: $KEY'
    expect(formatHeaders(parseHeaders(text).headers)).toBe(text)
  })
})

describe('mergeEnv', () => {
  it('adds the variables the headers read, once, and keeps what was known of the others', () => {
    const before = [{ name: 'A', description: 'Kept', required: false }]
    expect(
      mergeEnv(
        ['A', 'B'],
        [
          { name: 'X', env: 'B', prefix: '' },
          { name: 'Y', env: 'C', prefix: '' },
        ],
        before,
      ),
    ).toEqual([
      { name: 'A', description: 'Kept', required: false },
      { name: 'B', description: null, required: true },
      { name: 'C', description: null, required: true },
    ])
  })
})

describe('toolLocation', () => {
  it('says how each package registry starts the server, with the fixed arguments', () => {
    expect(toolLocation(GITHUB)).toBe('npx -y @acme/github-mcp@1.2.0 --read-only')
    expect(
      toolLocation({
        ...GITHUB,
        args: [],
        package: { registryType: 'pypi', identifier: 'mcp-x', version: '0.3.0' },
      }),
    ).toBe('uvx mcp-x==0.3.0')
    expect(
      toolLocation({
        ...GITHUB,
        args: [],
        package: { registryType: 'oci', identifier: 'ghcr.io/a/b', version: '2.0' },
      }),
    ).toBe('docker run -i --rm ghcr.io/a/b:2.0')
  })

  it('gives the command of a custom server and the address of a remote one', () => {
    expect(toolLocation({ ...GITHUB, package: null, command: './bin/mcp' })).toBe(
      './bin/mcp --read-only',
    )
    expect(toolLocation(BILLING)).toBe('https://billing.example.com/v1')
  })

  it('gives none for a command line tool', () => {
    expect(toolLocation(GITHUB_CLI)).toBeNull()
  })
})

describe('builtinTools', () => {
  const slugs = (search: string, agentGithub: boolean) =>
    builtinTools(search, agentGithub).map((tool) => tool.slug)

  it('offers the GitHub CLI only while agents may act on GitHub', () => {
    expect(slugs('', true)).toEqual(['coreloom-uml', 'github-cli'])
    expect(slugs('', false)).toEqual(['coreloom-uml'])
    expect(slugs('github', false)).toEqual([])
  })

  it('finds one by its name or its identifier, whatever the case', () => {
    expect(slugs('GitHub', true)).toEqual(['github-cli'])
    expect(slugs('github-c', true)).toEqual(['github-cli'])
    expect(slugs('CORELOOM', true)).toEqual(['coreloom-uml'])
    expect(slugs('postgres', true)).toEqual([])
  })
})

describe('missingValues', () => {
  it('lists the required variables without a saved value', () => {
    const tool = {
      ...GITHUB,
      env: [
        { name: 'GITHUB_TOKEN', description: null, required: true },
        { name: 'GITHUB_HOST', description: null, required: false },
        { name: 'SAVED', description: null, required: true },
      ],
      values: [{ name: 'SAVED', hint: 'abcd', updatedAt: '2026-12-06T00:00:00.000Z' }],
    } as AgentToolItem
    expect(missingValues(tool)).toEqual(['GITHUB_TOKEN'])
  })
})

describe('toolFiles', () => {
  const files = [
    { path: '.mcp.json', content: JSON.stringify({ mcpServers: { github: {} } }) },
    { path: '.vscode/mcp.json', content: JSON.stringify({ servers: { github: {} } }) },
    { path: '.cursor/mcp.json', content: JSON.stringify({ mcpServers: { other: {} } }) },
    { path: '.claude/settings.json', content: '{ not json' },
    {
      path: '.codex/config.toml',
      content:
        'sandbox_mode = "workspace-write"\nmcp_servers.github = { command = "coreloom-uml" }\n',
    },
    {
      path: 'AGENTS.md',
      content:
        '## Tools\n\n- **GitHub** (MCP server `github`).\n- **Billing API** (HTTP API at <https://billing.example.com/v1>).',
    },
  ]

  it('finds the settings that declare a server and the instructions that list it', () => {
    expect(toolFiles(GITHUB, files)).toEqual([
      '.mcp.json',
      '.vscode/mcp.json',
      '.codex/config.toml',
      'AGENTS.md',
    ])
  })

  it('finds an API in the instructions only', () => {
    expect(toolFiles(BILLING, files)).toEqual(['AGENTS.md'])
  })

  it('finds a command line tool in the instructions only', () => {
    const own = [
      { path: '.mcp.json', content: JSON.stringify({ mcpServers: { 'github-cli': {} } }) },
      { path: 'AGENTS.md', content: '## Tools\n\n- **GitHub CLI** (command `gh`). Use gh.' },
    ]
    expect(toolFiles(GITHUB_CLI, own)).toEqual(['AGENTS.md'])
    expect(toolFiles(GITHUB_CLI, files)).toEqual([])
  })

  it('does not take a server whose slug only starts the same', () => {
    expect(toolFiles({ ...GITHUB, slug: 'git' }, files)).toEqual([])
  })
})

describe('toolSlug', () => {
  it('makes an identifier from a name', () => {
    expect(toolSlug('  Équipe — GitHub API!  ')).toBe('equipe-github-api')
  })
})
