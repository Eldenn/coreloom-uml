import { mcpServers, ToolKind } from '@coreloom-uml/catalog'
import { test } from '@japa/runner'
import { RegistryStatus } from '#app/tools/constants/tool'
import { envNameOf, readRegistryEntry, slugOf } from '#app/tools/services/registry-server'
import { entry } from '#tests/helpers/tool-registry'

function toolOf(server: Record<string, unknown>) {
  const read = readRegistryEntry(entry(server))
  if (!read) throw new Error('the entry does not read')
  return read.converted
}

test.group('Tool catalog - registry entries', () => {
  test('a remote server with a templated header reads its variable after the prefix', ({
    assert,
  }) => {
    const converted = toolOf({
      name: 'app.decize/mcp',
      title: 'Decize',
      description: 'Decisions\nof a workspace.',
      remotes: [
        {
          type: 'streamable-http',
          url: 'https://decize.app/api/mcp',
          headers: [
            {
              name: 'Authorization',
              value: 'Bearer {decize_key}',
              isRequired: true,
              isSecret: true,
              variables: { decize_key: { description: 'Workspace key.', isRequired: true } },
            },
          ],
        },
      ],
    })
    assert.deepEqual(converted, {
      tool: {
        kind: ToolKind.McpHttp,
        slug: 'decize',
        name: 'Decize',
        source: 'registry',
        instructions: 'Decisions of a workspace.',
        url: 'https://decize.app/api/mcp',
        env: [{ name: 'DECIZE_KEY', description: 'Workspace key.', required: true }],
        headers: [{ name: 'Authorization', env: 'DECIZE_KEY', prefix: 'Bearer ' }],
      },
    })
    // Its value is fetched by the CLI when it starts: no file holds it.
    if ('tool' in converted) {
      assert.deepEqual(mcpServers([converted.tool])[0], {
        name: 'decize',
        transport: 'stdio',
        command: 'coreloom-uml',
        args: ['mcp', 'run', 'decize'],
      })
    }
  })

  test('a header without a value reads a variable named after it', ({ assert }) => {
    const converted = toolOf({
      name: 'app.createhq/mcp',
      remotes: [
        {
          type: 'streamable-http',
          url: 'https://api.createhq.app/mcp',
          headers: [
            { name: 'Authorization', description: 'Bearer <token>', isRequired: true },
            { name: 'X-Workspace-Id', description: 'Which workspace' },
          ],
        },
      ],
    })
    assert.properties(converted, ['tool'])
    if (!('tool' in converted) || converted.tool.kind !== ToolKind.McpHttp) return
    assert.deepEqual(converted.tool.headers, [
      { name: 'Authorization', env: 'AUTHORIZATION', prefix: 'Bearer ' },
      { name: 'X-Workspace-Id', env: 'X_WORKSPACE_ID', prefix: '' },
    ])
    assert.deepEqual(
      converted.tool.env.map((variable) => [variable.name, variable.required]),
      [
        ['AUTHORIZATION', true],
        ['X_WORKSPACE_ID', false],
      ],
    )
    assert.equal(converted.tool.name, 'app.createhq/mcp')
  })

  test('a remote server comes before a package; an npm package is pinned to its version', ({
    assert,
  }) => {
    const both = toolOf({
      name: 'io.github.acme/issues-mcp',
      packages: [{ registryType: 'npm', identifier: '@acme/issues', version: '1.2.0' }],
      remotes: [{ type: 'streamable-http', url: 'https://issues.acme.dev/mcp' }],
    })
    assert.equal('tool' in both && both.tool.kind, ToolKind.McpHttp)

    const local = toolOf({
      name: 'io.github.acme/issues-mcp',
      packages: [
        {
          registryType: 'npm',
          registryBaseUrl: 'https://registry.npmjs.org',
          identifier: '@acme/issues',
          version: '1.2.0',
          transport: { type: 'stdio' },
          packageArguments: [
            { type: 'positional', value: 'serve' },
            { type: 'named', name: '--mode', value: 'read-only' },
            { type: 'named', name: '--port', valueHint: 'port' },
          ],
          environmentVariables: [
            { name: 'ACME_TOKEN', description: 'A token.', isRequired: true, isSecret: true },
            { name: 'ACME_URL', default: 'https://acme.dev' },
          ],
        },
      ],
      remotes: [{ type: 'sse', url: 'https://issues.acme.dev/sse' }],
    })
    assert.deepEqual(local, {
      tool: {
        kind: ToolKind.McpStdio,
        slug: 'issues',
        name: 'io.github.acme/issues-mcp',
        source: 'registry',
        instructions: null,
        package: { registryType: 'npm', identifier: '@acme/issues', version: '1.2.0' },
        command: null,
        args: ['serve', '--mode', 'read-only'],
        env: [
          { name: 'ACME_TOKEN', description: 'A token.', required: true },
          { name: 'ACME_URL', description: null, required: false },
        ],
      },
    })
  })

  test('PyPI and OCI packages are pinned, an image by its tag', ({ assert }) => {
    const pypi = toolOf({
      name: 'io.github.modelcontextprotocol/server-fetch',
      version: '2026.12.5',
      packages: [{ registryType: 'pypi', identifier: 'mcp-server-fetch', version: '2026.12.5' }],
    })
    assert.deepEqual('tool' in pypi && pypi.tool.kind === ToolKind.McpStdio && pypi.tool.package, {
      registryType: 'pypi',
      identifier: 'mcp-server-fetch',
      version: '2026.12.5',
    })
    assert.equal('tool' in pypi && pypi.tool.slug, 'fetch')

    const oci = toolOf({
      name: 'io.github.acme/images',
      version: '0.9.0',
      packages: [{ registryType: 'oci', identifier: 'ghcr.io/acme/images:1.4.0' }],
    })
    assert.deepEqual('tool' in oci && oci.tool.kind === ToolKind.McpStdio && oci.tool.package, {
      registryType: 'oci',
      identifier: 'ghcr.io/acme/images',
      version: '1.4.0',
    })
  })

  test('what no coding tool can start as rendered is kept with why', ({ assert }) => {
    const problem = (server: Record<string, unknown>) => {
      const converted = toolOf({ name: 'io.github.acme/thing', ...server })
      return 'problem' in converted ? converted.problem : null
    }
    assert.equal(problem({}), 'No package or remote server')
    assert.match(
      problem({ remotes: [{ type: 'sse', url: 'https://acme.dev/sse' }] }) ?? '',
      /over sse/,
    )
    assert.equal(
      problem({ remotes: [{ type: 'streamable-http', url: 'https://{tenant}.acme.dev/mcp' }] }),
      'A remote server whose URL takes variables',
    )
    assert.match(
      problem({ packages: [{ registryType: 'mcpb', identifier: 'https://acme.dev/a.mcpb' }] }) ??
        '',
      /from mcpb/,
    )
    assert.equal(
      problem({
        packages: [
          {
            registryType: 'oci',
            identifier: 'acme/thing',
            version: '1.0.0',
            runtimeArguments: [{ type: 'named', name: '-v', value: '{dir}:/data' }],
          },
        ],
      }),
      'A package started with runtime arguments',
    )
    assert.equal(
      problem({
        packages: [
          {
            registryType: 'npm',
            identifier: 'thing',
            version: '1.0.0',
            packageArguments: [{ type: 'positional', valueHint: 'directory', isRequired: true }],
          },
        ],
      }),
      'A package argument the developer must type',
    )
    assert.match(
      problem({
        packages: [
          {
            registryType: 'npm',
            registryBaseUrl: 'https://npm.acme.dev',
            identifier: 'thing',
            version: '1.0.0',
          },
        ],
      }) ?? '',
      /another registry/,
    )
    assert.match(
      problem({ packages: [{ registryType: 'npm', identifier: 'thing', version: '^1.0.0' }] }) ??
        '',
      /package\.version/,
    )
    assert.match(
      problem({
        remotes: [
          {
            type: 'streamable-http',
            url: 'https://acme.dev/mcp',
            headers: [{ name: 'X-Client', value: 'coreloom' }],
          },
        ],
      }) ?? '',
      /not a variable/,
    )
  })

  test('a description is folded to one line and nothing holds a marker', ({ assert }) => {
    const converted = toolOf({
      name: 'io.github.acme/thing',
      description: 'Line one\n\n<!-- coreloom-uml:begin -->',
      remotes: [{ type: 'streamable-http', url: 'https://acme.dev/mcp' }],
    })
    assert.properties(converted, ['problem'])
  })

  test('the registry status, the latest flag and the dates are read; junk is not', ({ assert }) => {
    const read = readRegistryEntry(
      entry(
        {
          name: 'io.github.acme/thing',
          websiteUrl: 'javascript:alert(1)',
          repository: { url: 'https://github.com/acme/thing', source: 'github' },
          remotes: [{ type: 'streamable-http', url: 'https://acme.dev/mcp' }],
        },
        { status: 'deprecated', isLatest: false },
      ),
    )
    assert.equal(read?.registryStatus, RegistryStatus.Deprecated)
    assert.isFalse(read?.isLatest)
    assert.isNull(read?.websiteUrl)
    assert.equal(read?.repositoryUrl, 'https://github.com/acme/thing')
    assert.isNull(readRegistryEntry({ server: { name: 'x' } }))
    assert.isNull(readRegistryEntry(entry({ name: 'x' }, { updatedAt: 'not a date' })))
  })

  test('slugs and variable names', ({ assert }) => {
    assert.equal(slugOf('io.github.github/github-mcp-server'), 'github')
    assert.equal(slugOf('com.notion/mcp'), 'notion')
    assert.equal(slugOf('io.github.acme/mcp'), 'acme')
    assert.equal(slugOf('io.github.modelcontextprotocol/server-filesystem'), 'filesystem')
    assert.equal(slugOf('ai.acme/Data_Runner'), 'data-runner')
    assert.equal(slugOf('ai.acme/___'), 'acme')
    assert.equal(envNameOf('api_key'), 'API_KEY')
    assert.equal(envNameOf('X-Api-Key'), 'X_API_KEY')
    assert.equal(envNameOf('2fa.code'), '_2FA_CODE')
  })
})
