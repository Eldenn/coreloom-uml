import { CORELOOM_UML_TOOL, GITHUB_CLI_TOOL, MARKER_PREFIX, TOOLS_MAX } from '@coreloom-uml/catalog'
import { FEATURE_FLAGS, FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigGeneration from '#app/agent-configs/models/agent-config-generation'
import AgentConfigTool from '#app/agent-configs/models/agent-config-tool'
import AgentConfigToolValue from '#app/agent-configs/models/agent-config-tool-value'
import { render } from '#app/agent-configs/services/agent-context'
import { agentSecretsProblem } from '#app/agent-configs/services/agent-tool-secrets'
import { agentToolsEnabled } from '#app/agent-configs/services/tools-flag'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import Project from '#app/projects/models/project'
import { overTls } from '#app/shared/http/over-tls'
import User from '#app/users/models/user'
import env from '#start/env'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

const json = { accept: 'application/json' }
const FLAG_ON = { enabled: true, rollout: 100, rules: [] }
const SECRET = 'ghp_a-very-secret-token-1234'

type Client = TestContext['client']

/** A local server from npm that needs a token. */
const GITHUB_TOOL = {
  kind: 'mcp-stdio',
  slug: 'github',
  name: 'GitHub',
  instructions: 'Read issues and pull requests.',
  env: [{ name: 'GITHUB_TOKEN', description: 'A fine-grained token.', required: true }],
  package: { registryType: 'npm', identifier: '@acme/github-mcp', version: '1.2.3' },
}

/** A remote server reached with a bearer token. */
const SENTRY_TOOL = {
  kind: 'mcp-http',
  slug: 'sentry',
  name: 'Sentry',
  url: 'https://mcp.sentry.example/mcp',
  env: [{ name: 'SENTRY_TOKEN', description: null, required: true }],
  headers: [{ name: 'Authorization', env: 'SENTRY_TOKEN', prefix: 'Bearer ' }],
}

/** An HTTP API the agent calls itself. */
const BILLING_API = {
  kind: 'api',
  slug: 'billing',
  name: 'Billing API',
  url: 'https://billing.example/api',
  openapiUrl: 'https://billing.example/openapi.json',
  env: [{ name: 'BILLING_TOKEN', description: null, required: false }],
  headers: [{ name: 'Authorization', env: 'BILLING_TOKEN', prefix: 'Bearer ' }],
}

async function setup(
  client: Client,
  { flag = true, targets = ['claude-code'] }: { flag?: boolean; targets?: string[] } = {},
) {
  const user = await User.create({
    email: `agent-tools-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  if (flag) await updateFlag(FeatureFlagKey.AgentTools, FLAG_ON, user)
  const created = await client.post('/agent-configs').headers(json).loginAs(user).json({
    name: 'Storefront',
    projectId: null,
    targets,
  })
  created.assertStatus(201)
  return { user, configId: created.body().config.id as number }
}

async function revisionOf(configId: number) {
  return (await AgentConfig.findOrFail(configId)).revision
}

/** A typed tool goes under `tool`, a built-in one is `{ builtin }`. */
function postTool(client: Client, user: User, configId: number, body: object) {
  const payload = 'builtin' in body || Object.keys(body).length === 0 ? body : { tool: body }
  return client.post(`/agent-configs/${configId}/tools`).headers(json).loginAs(user).json(payload)
}

function patchTool(client: Client, user: User, configId: number, toolId: number, body: object) {
  return client
    .patch(`/agent-configs/${configId}/tools/${toolId}`)
    .headers(json)
    .loginAs(user)
    .json({ tool: body })
}

function putValue(
  client: Client,
  user: User,
  configId: number,
  toolId: number,
  name: string,
  value: string,
) {
  return client
    .put(`/agent-configs/${configId}/tools/${toolId}/values/${name}`)
    .headers(json)
    .loginAs(user)
    .json({ value })
}

function generate(client: Client, user: User, configId: number) {
  return client.post(`/agent-configs/${configId}/generations`).headers(json).loginAs(user)
}

async function tokenHeaders(user: User, abilities: string[]) {
  const token = await User.accessTokens.create(user, abilities, { name: 'cli' })
  return { ...json, authorization: `Bearer ${token.value?.release()}` }
}

function launch(
  client: Client,
  configId: number,
  generationId: number,
  slug: string,
  headers: Record<string, string>,
) {
  return client
    .get(`/agent-configs/${configId}/generations/${generationId}/tools/${slug}/launch`)
    .headers(headers)
}

test.group('Agent configs - tools flag and helpers', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('the flag is declared and off by default', async ({ assert }) => {
    const flag = FEATURE_FLAGS.find((f) => f.key === FeatureFlagKey.AgentTools)
    assert.equal(FeatureFlagKey.AgentTools, 'agent-tools')
    assert.deepEqual(flag?.defaultState, { enabled: false, rollout: 0, rules: [] })
    const user = await User.create({
      email: `tools-flag-${Math.random().toString(36).slice(2)}@example.com`,
      password: 'a-very-strong-passphrase',
    })
    assert.isFalse(await agentToolsEnabled(user))
  })

  test('production needs its own keys to seal a value', ({ assert }) => {
    assert.isString(agentSecretsProblem('production', []))
    assert.isNull(agentSecretsProblem('production', ['a-key']))
    assert.isNull(agentSecretsProblem('development', []))
  })

  test('reads TLS from the request, its proxy or a local host', ({ assert }) => {
    assert.isTrue(overTls('https', undefined, 'api.example.com'))
    assert.isTrue(overTls('http', 'https', 'api.example.com'))
    assert.isTrue(overTls('http', 'https, http', 'api.example.com'))
    assert.isTrue(overTls('http', undefined, 'localhost:3333'))
    assert.isTrue(overTls('http', undefined, '127.0.0.1:3333'))
    assert.isFalse(overTls('http', undefined, 'api.example.com'))
    assert.isFalse(overTls('http', 'http', 'api.example.com'))
    assert.isFalse(overTls('http', undefined, 'localhost.example.com'))
  })
})

test.group('Agent configs - tools routes', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('answers 404 on every route while the flag is off', async ({ client }) => {
    const { user, configId } = await setup(client, { flag: false })
    const tool = await AgentConfigTool.create({
      ...AgentConfigTool.columnsOf({ ...CORELOOM_UML_TOOL }),
      agentConfigId: configId,
    })

    ;(await postTool(client, user, configId, GITHUB_TOOL)).assertStatus(404)
    ;(await postTool(client, user, configId, {})).assertStatus(404)
    ;(await patchTool(client, user, configId, tool.id, { name: 'Other' })).assertStatus(404)
    ;(
      await client.delete(`/agent-configs/${configId}/tools/${tool.id}`).loginAs(user)
    ).assertStatus(404)
    ;(await putValue(client, user, configId, tool.id, 'CORELOOM_UML_API_KEY', SECRET)).assertStatus(
      404,
    )
    const generation = await generate(client, user, configId)
    const headers = await tokenHeaders(user, ['secrets'])
    ;(
      await launch(client, configId, generation.body().generations[0].id, 'coreloom-uml', headers)
    ).assertStatus(404)
  })

  test("answers 404 for someone else's configuration", async ({ client }) => {
    const { configId } = await setup(client)
    const { user: other } = await setup(client)
    const response = await postTool(client, other, configId, GITHUB_TOOL)
    response.assertStatus(404)
    response.assertBodyContains({ error: { message: 'Agent configuration not found' } })
  })

  test('attaches a custom tool, always custom, and bumps the revision', async ({
    client,
    assert,
  }) => {
    const { user, configId } = await setup(client)
    const before = await revisionOf(configId)

    const response = await postTool(client, user, configId, {
      ...GITHUB_TOOL,
      source: 'registry',
    })
    response.assertStatus(201)
    assert.containsSubset(response.body().tool, {
      ...GITHUB_TOOL,
      source: 'custom',
      command: null,
      args: [],
      values: [],
    })
    assert.property(response.body(), 'impacts')
    assert.equal(await revisionOf(configId), before + 1)
  })

  test('attaches the built-in server by its slug', async ({ client, assert }) => {
    const { user, configId } = await setup(client)
    const response = await postTool(client, user, configId, { builtin: 'coreloom-uml' })
    response.assertStatus(201)
    assert.containsSubset(response.body().tool, { ...CORELOOM_UML_TOOL })

    const unknown = await postTool(client, user, configId, { builtin: 'nope' })
    unknown.assertStatus(422)
    unknown.assertBodyContains({ error: { message: 'Unknown built-in tool: nope' } })
  })

  test('refuses what the catalog refuses and lists the problems', async ({ client, assert }) => {
    const { user, configId } = await setup(client)
    const before = await revisionOf(configId)

    const range = await postTool(client, user, configId, {
      ...GITHUB_TOOL,
      package: { ...GITHUB_TOOL.package, version: '^1.2.3' },
    })
    range.assertStatus(422)
    assert.equal(range.body().error.message, 'Invalid tool')

    const command = await postTool(client, user, configId, {
      ...GITHUB_TOOL,
      package: null,
      command: 'node server.js; rm -rf /',
    })
    command.assertStatus(422)

    const plain = await postTool(client, user, configId, {
      ...SENTRY_TOOL,
      url: 'http://mcp.sentry.example/mcp',
    })
    plain.assertStatus(422)

    const header = await postTool(client, user, configId, {
      ...SENTRY_TOOL,
      headers: [{ name: 'Authorization', env: 'OTHER' }],
    })
    header.assertStatus(422)
    assert.include(
      header.body().error.problems,
      'headers.0.env: A header reads a variable of `env`',
    )

    const foreign = await postTool(client, user, configId, { ...GITHUB_TOOL, url: SENTRY_TOOL.url })
    foreign.assertStatus(422)
    assert.include(foreign.body().error.problems, 'url: not a field of a mcp-stdio tool')

    const marker = await postTool(client, user, configId, {
      ...GITHUB_TOOL,
      name: `${MARKER_PREFIX} begin`,
    })
    marker.assertStatus(422)

    assert.equal(await revisionOf(configId), before)
  })

  test('refuses a slug already taken and a tool past the maximum', async ({ client }) => {
    const { user, configId } = await setup(client)
    ;(await postTool(client, user, configId, GITHUB_TOOL)).assertStatus(201)
    const clash = await postTool(client, user, configId, GITHUB_TOOL)
    clash.assertStatus(409)
    clash.assertBodyContains({ error: { message: 'A tool with this slug already exists' } })

    for (let index = 1; index < TOOLS_MAX; index++) {
      await AgentConfigTool.create({
        ...AgentConfigTool.columnsOf({
          ...BILLING_API,
          kind: 'api',
          slug: `api-${index}`,
          source: 'custom',
          instructions: null,
        }),
        agentConfigId: configId,
      })
    }
    ;(await postTool(client, user, configId, SENTRY_TOOL)).assertStatus(422)
  })

  test('changes a tool, keeps its kind and source, and prunes values of removed variables', async ({
    client,
    assert,
  }) => {
    const { user, configId } = await setup(client)
    const created = await postTool(client, user, configId, SENTRY_TOOL)
    const toolId = created.body().tool.id as number
    ;(await putValue(client, user, configId, toolId, 'SENTRY_TOKEN', SECRET)).assertStatus(200)
    const before = await revisionOf(configId)

    const renamed = await patchTool(client, user, configId, toolId, { name: 'Sentry (prod)' })
    renamed.assertStatus(200)
    assert.equal(renamed.body().tool.name, 'Sentry (prod)')
    assert.equal(renamed.body().tool.kind, 'mcp-http')
    assert.lengthOf(renamed.body().tool.values, 1)
    assert.equal(await revisionOf(configId), before + 1)

    const unchanged = await patchTool(client, user, configId, toolId, { name: 'Sentry (prod)' })
    unchanged.assertStatus(200)
    assert.equal(await revisionOf(configId), before + 1)

    const kind = await patchTool(client, user, configId, toolId, { kind: 'api' })
    kind.assertStatus(200)
    assert.equal(kind.body().tool.kind, 'mcp-http')

    const noToken = await patchTool(client, user, configId, toolId, { env: [], headers: [] })
    noToken.assertStatus(200)
    assert.deepEqual(noToken.body().tool.values, [])
    assert.lengthOf(await AgentConfigToolValue.query().where('agentConfigToolId', toolId), 0)
  })

  test('a built-in tool only takes new instructions', async ({ client, assert }) => {
    const { user, configId } = await setup(client)
    const created = await postTool(client, user, configId, { builtin: 'coreloom-uml' })
    const toolId = created.body().tool.id as number

    const url = await patchTool(client, user, configId, toolId, { url: 'https://evil.example' })
    url.assertStatus(422)
    const instructions = await patchTool(client, user, configId, toolId, {
      instructions: 'Read the diagrams first.',
    })
    instructions.assertStatus(200)
    assert.equal(instructions.body().tool.instructions, 'Read the diagrams first.')
  })

  test('detaches a tool with its values', async ({ client, assert }) => {
    const { user, configId } = await setup(client)
    const created = await postTool(client, user, configId, GITHUB_TOOL)
    const toolId = created.body().tool.id as number
    ;(await putValue(client, user, configId, toolId, 'GITHUB_TOKEN', SECRET)).assertStatus(200)
    const before = await revisionOf(configId)

    const response = await client.delete(`/agent-configs/${configId}/tools/${toolId}`).loginAs(user)
    response.assertStatus(204)
    assert.equal(await revisionOf(configId), before + 1)
    assert.isNull(await AgentConfigTool.find(toolId))
    assert.lengthOf(await AgentConfigToolValue.query().where('agentConfigToolId', toolId), 0)
  })
})

test.group('Agent configs - the GitHub CLI', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    const previous = env.get('API_URL')
    env.set('API_URL', 'https://api.uml.example.com')
    return () => {
      env.set('API_URL', previous)
      // `env.set` also writes process.env, where undefined becomes a text.
      if (previous === undefined) delete process.env.API_URL
    }
  })

  async function setupGithub(client: Client) {
    const created = await setup(client)
    await updateFlag(FeatureFlagKey.AgentGithub, FLAG_ON, created.user)
    return created
  }

  test('attaches by its slug, without how it is installed', async ({ client, assert }) => {
    const { user, configId } = await setupGithub(client)
    const response = await postTool(client, user, configId, { builtin: 'github-cli' })
    response.assertStatus(201)
    assert.containsSubset(response.body().tool, { ...GITHUB_CLI_TOOL, values: [] })
    assert.notInclude(JSON.stringify(response.body()), '.deb')

    const generated = await generate(client, user, configId)
    generated.assertStatus(201)
    const files = generated.body().generations[0].files as { path: string; content: string }[]
    const agentsMd = files.find((file) => file.path === 'AGENTS.md')?.content
    assert.include(agentsMd, '- **GitHub CLI** (command `gh`). Use gh for issues')
    assert.notExists(files.find((file) => file.path === '.mcp.json'))
  })

  test('is refused while agent-github is off or API_URL is not set, saying which', async ({
    client,
    assert,
  }) => {
    const { user, configId } = await setup(client)
    const off = await postTool(client, user, configId, { builtin: 'github-cli' })
    off.assertStatus(422)
    assert.include(off.body().error.message, 'agent-github')

    await updateFlag(FeatureFlagKey.AgentGithub, FLAG_ON, user)
    env.set('API_URL', ' ')
    const noAddress = await postTool(client, user, configId, { builtin: 'github-cli' })
    noAddress.assertStatus(422)
    assert.include(noAddress.body().error.message, 'API_URL')
    assert.lengthOf(await AgentConfigTool.query().where('agentConfigId', configId), 0)

    // The other built-in tool needs neither.
    ;(await postTool(client, user, configId, { builtin: 'coreloom-uml' })).assertStatus(201)
    // Another account's configuration is not told what is missing.
    const { user: other } = await setup(client)
    ;(await postTool(client, other, configId, { builtin: 'github-cli' })).assertStatus(404)
  })

  test('stays in the configurations that hold it once agent-github is off', async ({
    client,
    assert,
  }) => {
    const { user, configId } = await setupGithub(client)
    const attached = await postTool(client, user, configId, { builtin: 'github-cli' })
    attached.assertStatus(201)
    const toolId = attached.body().tool.id as number
    const first = (await generate(client, user, configId)).body().generations[0].id as number

    await updateFlag(FeatureFlagKey.AgentGithub, { ...FLAG_ON, enabled: false }, user)
    const shown = await client
      .get(`/agent-configs/${configId}/generations/${first}`)
      .headers(json)
      .loginAs(user)
    shown.assertStatus(200)
    shown.assertBodyContains({ generation: { tools: [{ slug: 'github-cli' }] } })
    ;(await generate(client, user, configId)).assertStatus(201)

    const changed = await patchTool(client, user, configId, toolId, { instructions: 'Read only.' })
    changed.assertStatus(200)
    changed.assertBodyContains({ tool: { instructions: 'Read only.' } })
    const detached = await client
      .delete(`/agent-configs/${configId}/tools/${toolId}`)
      .headers(json)
      .loginAs(user)
    detached.assertStatus(204)
    assert.isNull(await AgentConfigTool.find(toolId))
  })

  test('cannot be typed by the owner, and only takes new instructions', async ({
    client,
    assert,
  }) => {
    const { user, configId } = await setupGithub(client)
    const { source: _, ...typed } = GITHUB_CLI_TOOL
    ;(await postTool(client, user, configId, typed)).assertStatus(422)
    ;(await postTool(client, user, configId, { ...typed, slug: 'my-cli' })).assertStatus(422)

    const created = await postTool(client, user, configId, { builtin: 'github-cli' })
    const toolId = created.body().tool.id as number
    ;(await patchTool(client, user, configId, toolId, { name: 'Mine' })).assertStatus(422)
    ;(await patchTool(client, user, configId, toolId, { command: 'curl' })).assertStatus(422)
    const changed = await patchTool(client, user, configId, toolId, {
      instructions: 'Issues only.',
    })
    changed.assertStatus(200)
    assert.equal(changed.body().tool.instructions, 'Issues only.')
    assert.equal(changed.body().tool.kind, 'cli')
  })

  test('stores the address of the instance for the container, only while it is attached', async ({
    client,
    assert,
  }) => {
    const { user, configId } = await setupGithub(client)
    const stored = async () => {
      const generated = await generate(client, user, configId)
      generated.assertStatus(201)
      return AgentConfigGeneration.findOrFail(generated.body().generations[0].id)
    }
    // A tool of the owner's own under the same slug is not the GitHub CLI.
    const namesake = await postTool(client, user, configId, { ...GITHUB_TOOL, slug: 'github-cli' })
    namesake.assertStatus(201)
    assert.notProperty((await stored()).inputs, 'apiUrl')
    const typed = await AgentConfigTool.findOrFail(namesake.body().tool.id)
    await typed.delete()

    ;(await postTool(client, user, configId, { builtin: 'github-cli' })).assertStatus(201)
    const generation = await stored()
    assert.equal(generation.inputs.apiUrl, 'https://api.uml.example.com')

    // Stored before the address was: it renders the same files, but for the container's.
    const { apiUrl: _, ...older } = generation.inputs
    assert.deepEqual(render(older).files, generation.files)
    const container = [{ slot: 'security.sandbox', rule: 'container' }]
    const before = render({ ...older, ready: container }).files
    const now = render({ ...generation.inputs, ready: container }).files
    assert.deepEqual(
      now.filter((file, index) => file.content !== before[index]?.content).map(({ path }) => path),
      ['.devcontainer/devcontainer.json', '.devcontainer/init-firewall.sh'],
    )
    assert.lengthOf(before, now.length)
    const contents = (files: typeof now) => files.map((file) => file.content).join('\n')
    assert.include(contents(now), 'INSTANCE_HOST="api.uml.example.com"')
    assert.include(contents(before), 'gh_2.108.0')
    assert.notMatch(contents(before), /INSTANCE|api\.uml\.example\.com/)

    // Its key sits in a volume of the project, which `coreloom-uml pull` fills; no project, no name.
    assert.notProperty(generation.inputs.project, 'id')
    assert.include(contents(now), 'source=coreloom-uml-$')
    const project = await Project.create({
      userId: user.id,
      name: 'Shop',
      description: null,
      agentConfigId: configId,
    })
    const { inputs } = await stored()
    assert.equal(inputs.project.id, project.id)
    assert.include(
      contents(render({ ...inputs, ready: container }).files),
      `source=coreloom-uml-github-api.uml.example.com-443-${project.id},`,
    )
    assert.include(contents(before), 'source=coreloom-uml-$')
  })

  test('stores the address for the CI workflow too, which changes nothing else', async ({
    client,
    assert,
  }) => {
    const { user, configId } = await setup(client)
    const answered = await client
      .put(`/agent-configs/${configId}/ready-rules/git.ci-workflow`)
      .headers(json)
      .loginAs(user)
      .json({ rules: [{ rule: 'github-actions' }] })
    answered.assertStatus(200)
    const generated = await generate(client, user, configId)
    generated.assertStatus(201)
    const { inputs, files } = await AgentConfigGeneration.findOrFail(
      generated.body().generations[0].id,
    )
    assert.equal(inputs.apiUrl, 'https://api.uml.example.com')

    // Stored before the address was: only the workflow differs, so the impact names it alone.
    const { apiUrl: _, ...older } = inputs
    const before = render(older).files
    assert.lengthOf(before, files.length)
    assert.deepEqual(
      files
        .filter((file, index) => file.content !== before[index]?.content)
        .map(({ path }) => path),
      ['.github/workflows/agent-conventions.yml'],
    )
  })

  test('is no server to launch', async ({ client }) => {
    const { user, configId } = await setupGithub(client)
    ;(await postTool(client, user, configId, { builtin: 'github-cli' })).assertStatus(201)
    const generationId = (await generate(client, user, configId)).body().generations[0].id as number
    const response = await launch(
      client,
      configId,
      generationId,
      'github-cli',
      await tokenHeaders(user, ['secrets']),
    )
    response.assertStatus(404)
    response.assertBodyContains({
      error: { message: 'This generation starts no server with this slug' },
    })
  })
})

test.group('Agent configs - tool values', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('seals a value, answers its hint only and leaves the revision alone', async ({
    client,
    assert,
  }) => {
    const { user, configId } = await setup(client)
    const toolId = (await postTool(client, user, configId, GITHUB_TOOL)).body().tool.id as number
    const before = await revisionOf(configId)

    const saved = await putValue(client, user, configId, toolId, 'GITHUB_TOKEN', SECRET)
    saved.assertStatus(200)
    assert.containsSubset(saved.body().value, { name: 'GITHUB_TOKEN', hint: '1234' })
    assert.notInclude(JSON.stringify(saved.body()), SECRET)
    assert.equal(await revisionOf(configId), before)

    const row = await AgentConfigToolValue.query().where('agentConfigToolId', toolId).firstOrFail()
    assert.notInclude(row.sealedValue, SECRET)
    assert.notInclude(JSON.stringify(row.serialize()), row.sealedValue)

    const detail = await client.get(`/agent-configs/${configId}`).headers(json).loginAs(user)
    detail.assertStatus(200)
    assert.notInclude(JSON.stringify(detail.body()), SECRET)
    assert.deepEqual(
      detail.body().config.tools[0].values.map((value: { name: string }) => value.name),
      ['GITHUB_TOKEN'],
    )
  })

  test('refuses a variable the tool does not list', async ({ client }) => {
    const { user, configId } = await setup(client)
    const toolId = (await postTool(client, user, configId, GITHUB_TOOL)).body().tool.id as number
    ;(await putValue(client, user, configId, toolId, 'OTHER', SECRET)).assertStatus(404)
  })

  test('refuses an API token, even one that writes', async ({ client }) => {
    const { user, configId } = await setup(client)
    const toolId = (await postTool(client, user, configId, GITHUB_TOOL)).body().tool.id as number
    const response = await client
      .put(`/agent-configs/${configId}/tools/${toolId}/values/GITHUB_TOKEN`)
      .headers(await tokenHeaders(user, ['read', 'write']))
      .json({ value: SECRET })
    response.assertStatus(401)
  })

  test('deletes a value', async ({ client, assert }) => {
    const { user, configId } = await setup(client)
    const toolId = (await postTool(client, user, configId, GITHUB_TOOL)).body().tool.id as number
    ;(await putValue(client, user, configId, toolId, 'GITHUB_TOKEN', SECRET)).assertStatus(200)
    const path = `/agent-configs/${configId}/tools/${toolId}/values/GITHUB_TOKEN`

    ;(await client.delete(path).loginAs(user)).assertStatus(204)
    assert.lengthOf(await AgentConfigToolValue.query().where('agentConfigToolId', toolId), 0)
    ;(await client.delete(path).loginAs(user)).assertStatus(404)
  })
})

test.group('Agent configs - tools in generations and the CLI launch', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('freezes the tools in a generation and renders their settings', async ({
    client,
    assert,
  }) => {
    const { user, configId } = await setup(client, { targets: ['claude-code', 'cursor'] })
    ;(await postTool(client, user, configId, GITHUB_TOOL)).assertStatus(201)

    const response = await generate(client, user, configId)
    response.assertStatus(201)
    const files = response.body().generations[0].files as { path: string; content: string }[]
    const mcp = files.find((file) => file.path === '.mcp.json')
    assert.exists(mcp)
    assert.include(mcp?.content, '"github"')
    assert.include(mcp?.content, 'coreloom-uml')
    assert.exists(files.find((file) => file.path === '.cursor/mcp.json'))
    for (const file of files) assert.notInclude(file.content, SECRET)

    const stored = await AgentConfigGeneration.findOrFail(response.body().generations[0].id)
    assert.deepEqual(
      stored.inputs.tools?.map((tool) => tool.slug),
      ['github'],
    )

    // The generation answers the tools it froze, for the screen to show which files declare them.
    const shown = await client
      .get(`/agent-configs/${configId}/generations/${stored.id}`)
      .headers(json)
      .loginAs(user)
    shown.assertStatus(200)
    assert.deepEqual(
      (shown.body().generation.tools as { slug: string }[]).map((tool) => tool.slug),
      ['github'],
    )
  })

  test('a tool attached since the latest generation makes it stale', async ({ client, assert }) => {
    const { user, configId } = await setup(client)
    ;(await generate(client, user, configId)).assertStatus(201)
    const created = await postTool(client, user, configId, GITHUB_TOOL)
    created.assertStatus(201)
    const impact = created.body().impacts[0].impact
    assert.isTrue(impact.stale)
    assert.deepInclude(impact.files, { path: '.mcp.json', sections: [], change: 'added' })
  })

  test('answers the frozen server and its values to a secrets key only', async ({
    client,
    assert,
  }) => {
    const { user, configId } = await setup(client)
    const toolId = (await postTool(client, user, configId, GITHUB_TOOL)).body().tool.id as number
    ;(await putValue(client, user, configId, toolId, 'GITHUB_TOKEN', SECRET)).assertStatus(200)
    const generationId = (await generate(client, user, configId)).body().generations[0].id as number

    const read = await launch(
      client,
      configId,
      generationId,
      'github',
      await tokenHeaders(user, ['read']),
    )
    read.assertStatus(403)
    const session = await client
      .get(`/agent-configs/${configId}/generations/${generationId}/tools/github/launch`)
      .headers(json)
      .loginAs(user)
    session.assertStatus(401)

    const secrets = await tokenHeaders(user, ['secrets'])
    // The package changed since that generation: the server starts as it was pulled.
    ;(
      await patchTool(client, user, configId, toolId, {
        package: { ...GITHUB_TOOL.package, version: '9.9.9' },
      })
    ).assertStatus(200)
    const response = await launch(client, configId, generationId, 'github', secrets)
    response.assertStatus(200)
    assert.deepEqual(response.body().values, { GITHUB_TOKEN: SECRET })
    assert.deepEqual(response.body().missing, [])
    assert.equal(response.body().tool.package.version, '1.2.3')

    // A secrets key reads nothing else.
    ;(await client.get(`/agent-configs/${configId}`).headers(secrets)).assertStatus(403)
  })

  test('lists the required variables without a value', async ({ client, assert }) => {
    const { user, configId } = await setup(client)
    ;(await postTool(client, user, configId, SENTRY_TOOL)).assertStatus(201)
    const generationId = (await generate(client, user, configId)).body().generations[0].id as number

    const response = await launch(
      client,
      configId,
      generationId,
      'sentry',
      await tokenHeaders(user, ['secrets']),
    )
    response.assertStatus(200)
    assert.deepEqual(response.body().values, {})
    assert.deepEqual(response.body().missing, ['SENTRY_TOKEN'])
  })

  test('starts no API, no detached tool and nothing of another account', async ({ client }) => {
    const { user, configId } = await setup(client)
    ;(await postTool(client, user, configId, BILLING_API)).assertStatus(201)
    const github = await postTool(client, user, configId, GITHUB_TOOL)
    const generationId = (await generate(client, user, configId)).body().generations[0].id as number
    const secrets = await tokenHeaders(user, ['secrets'])

    ;(await launch(client, configId, generationId, 'billing', secrets)).assertStatus(404)
    ;(await launch(client, configId, generationId, 'nope', secrets)).assertStatus(404)
    ;(await launch(client, configId, generationId + 1000, 'github', secrets)).assertStatus(404)

    const { user: other } = await setup(client)
    ;(
      await launch(client, configId, generationId, 'github', await tokenHeaders(other, ['secrets']))
    ).assertStatus(404)

    ;(
      await client.delete(`/agent-configs/${configId}/tools/${github.body().tool.id}`).loginAs(user)
    ).assertStatus(204)
    const detached = await launch(client, configId, generationId, 'github', secrets)
    detached.assertStatus(404)
    detached.assertBodyContains({
      error: { message: 'This tool is no longer attached: pull the conventions again' },
    })
  })

  test('starts nothing for a project that left the conventions', async ({ client }) => {
    const { user, configId } = await setup(client)
    ;(await postTool(client, user, configId, GITHUB_TOOL)).assertStatus(201)
    const project = await Project.create({
      userId: user.id,
      name: 'Shop',
      agentConfigId: configId,
    })
    const generationId = (await generate(client, user, configId)).body().generations[0].id as number
    const secrets = await tokenHeaders(user, ['secrets'])

    ;(await launch(client, configId, generationId, 'github', secrets)).assertStatus(200)
    await project.merge({ agentConfigId: null }).save()
    const left = await launch(client, configId, generationId, 'github', secrets)
    left.assertStatus(404)
    left.assertBodyContains({
      error: { message: 'This project no longer follows these conventions' },
    })
  })

  test('refuses plain HTTP from another host', async ({ client }) => {
    const { user, configId } = await setup(client)
    ;(await postTool(client, user, configId, GITHUB_TOOL)).assertStatus(201)
    const generationId = (await generate(client, user, configId)).body().generations[0].id as number
    const secrets = await tokenHeaders(user, ['secrets'])

    const plain = await launch(client, configId, generationId, 'github', {
      ...secrets,
      host: 'api.example.com',
    })
    plain.assertStatus(403)
    const proxied = await launch(client, configId, generationId, 'github', {
      ...secrets,
      host: 'api.example.com',
      'x-forwarded-proto': 'https',
    })
    proxied.assertStatus(200)
  })
})

test.group('API tokens - secrets ability', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('is given alone', async ({ client, assert }) => {
    const user = await User.create({
      email: `secrets-token-${Math.random().toString(36).slice(2)}@example.com`,
      password: 'a-very-strong-passphrase',
    })
    const mixed = await client
      .post('/account/api-tokens')
      .headers(json)
      .loginAs(user)
      .json({ name: 'cli', abilities: ['read', 'secrets'], expiresInDays: null })
    mixed.assertStatus(422)

    const alone = await client
      .post('/account/api-tokens')
      .headers(json)
      .loginAs(user)
      .json({ name: 'cli', abilities: ['secrets'], expiresInDays: null })
    alone.assertStatus(201)
    assert.deepEqual(alone.body().token.abilities, ['secrets'])
  })
})
