import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import AgentConfigRole from '#app/agent-configs/models/agent-config-role'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

const json = { accept: 'application/json' }
const FLAG_ON = { enabled: true, rollout: 100, rules: [] }

type Client = TestContext['client']

/** A local server from npm that needs a token. */
const GITHUB_TOOL = {
  kind: 'mcp-stdio',
  slug: 'github',
  name: 'GitHub',
  instructions: null,
  env: [{ name: 'GITHUB_TOKEN', description: null, required: true }],
  package: { registryType: 'npm', identifier: '@acme/github-mcp', version: '1.2.3' },
}

/** A remote server that needs nothing. */
const DOCS_TOOL = {
  kind: 'mcp-http',
  slug: 'docs',
  name: 'Docs',
  url: 'https://mcp.docs.example/mcp',
  env: [],
  headers: [],
}

const ROLE = {
  slug: 'implementer',
  name: 'Implementer',
  description: 'Implements a change.',
  mission: 'Implement the change.',
  rights: ['read', 'write', 'run-checks', 'network'],
}

/** A user with roles and tools on, and a configuration with GitHub and Docs attached. */
async function setup(client: Client, targets = ['claude-code', 'codex']) {
  const user = await User.create({
    email: `role-tools-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  await updateFlag(FeatureFlagKey.AgentRoles, FLAG_ON, user)
  await updateFlag(FeatureFlagKey.AgentTools, FLAG_ON, user)
  const created = await client.post('/agent-configs').headers(json).loginAs(user).json({
    name: 'Storefront',
    projectId: null,
    targets,
  })
  created.assertStatus(201)
  const configId = created.body().config.id as number
  const toolIds: Record<string, number> = {}
  for (const tool of [GITHUB_TOOL, DOCS_TOOL]) {
    const attached = await client
      .post(`/agent-configs/${configId}/tools`)
      .headers(json)
      .loginAs(user)
      .json({ tool })
    attached.assertStatus(201)
    toolIds[tool.slug] = attached.body().tool.id
  }
  return { user, configId, toolIds }
}

function postRole(client: Client, user: User, configId: number, body: object) {
  return client.post(`/agent-configs/${configId}/roles`).headers(json).loginAs(user).json(body)
}

const toolsOfRole = async (roleId: number) => (await AgentConfigRole.findOrFail(roleId)).tools

test.group('Agent configs - tools of a role', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('a role uses every tool unless it lists some', async ({ client, assert }) => {
    const { user, configId } = await setup(client)
    const all = await postRole(client, user, configId, ROLE)
    all.assertStatus(201)
    assert.isNull(all.body().role.tools)

    const some = await postRole(client, user, configId, {
      ...ROLE,
      slug: 'narrow',
      tools: ['github'],
    })
    some.assertStatus(201)
    assert.deepEqual(some.body().role.tools, ['github'])

    const preset = await postRole(client, user, configId, { preset: 'code-reviewer' })
    preset.assertStatus(201)
    assert.isNull(preset.body().role.tools)
  })

  test('refuses a tool the configuration does not have, and one listed twice', async ({
    client,
    assert,
  }) => {
    const { user, configId } = await setup(client)
    const unknown = await postRole(client, user, configId, { ...ROLE, tools: ['github', 'jira'] })
    unknown.assertStatus(422)
    assert.deepEqual(unknown.body().error.problems, [
      'tools: no tool of this configuration is named jira',
    ])
    ;(
      await postRole(client, user, configId, { ...ROLE, tools: ['github', 'github'] })
    ).assertStatus(422)
    ;(await postRole(client, user, configId, { ...ROLE, tools: ['Not a slug'] })).assertStatus(422)

    const created = await postRole(client, user, configId, ROLE)
    const roleId = created.body().role.id as number
    const changed = await client
      .patch(`/agent-configs/${configId}/roles/${roleId}`)
      .headers(json)
      .loginAs(user)
      .json({ tools: ['jira'] })
    changed.assertStatus(422)
    const narrowed = await client
      .patch(`/agent-configs/${configId}/roles/${roleId}`)
      .headers(json)
      .loginAs(user)
      .json({ tools: [] })
    narrowed.assertStatus(200)
    assert.deepEqual(narrowed.body().role.tools, [])
  })

  test('follows a tool renamed or detached', async ({ client, assert }) => {
    const { user, configId, toolIds } = await setup(client)
    const listed = await postRole(client, user, configId, { ...ROLE, tools: ['github', 'docs'] })
    const only = await postRole(client, user, configId, { ...ROLE, slug: 'only', tools: ['docs'] })
    const all = await postRole(client, user, configId, { ...ROLE, slug: 'all' })

    const renamed = await client
      .patch(`/agent-configs/${configId}/tools/${toolIds.github}`)
      .headers(json)
      .loginAs(user)
      .json({ tool: { slug: 'gh' } })
    renamed.assertStatus(200)
    assert.deepEqual(await toolsOfRole(listed.body().role.id), ['gh', 'docs'])

    const detached = await client
      .delete(`/agent-configs/${configId}/tools/${toolIds.docs}`)
      .loginAs(user)
    detached.assertStatus(204)
    assert.deepEqual(await toolsOfRole(listed.body().role.id), ['gh'])
    // A role that listed only that tool lists none, never all of them.
    assert.deepEqual(await toolsOfRole(only.body().role.id), [])
    assert.isNull(await toolsOfRole(all.body().role.id))
  })

  test('renders the tools of each role and answers what each tool does with them', async ({
    client,
    assert,
  }) => {
    const { user, configId } = await setup(client)
    ;(await postRole(client, user, configId, { ...ROLE, tools: ['docs'] })).assertStatus(201)

    const response = await client
      .post(`/agent-configs/${configId}/generations`)
      .headers(json)
      .loginAs(user)
    response.assertStatus(201)
    const generation = response.body().generations[0]
    const files = generation.files as { path: string; content: string }[]
    const agent = files.find((file) => file.path === '.claude/agents/implementer.md')
    assert.include(agent?.content, 'mcp__docs__*')
    assert.notInclude(agent?.content, 'mcp__github__*')
    assert.include(agent?.content, 'You must not use **GitHub** (MCP server `github`).')

    const roles = generation.roles as {
      target: string
      launch: string
      tools: { slug: string; status: string }[]
    }[]
    const codex = roles.find((item) => item.target === 'codex')
    assert.include(codex?.launch, '-c mcp_servers.github.enabled=false')
    assert.deepEqual(codex?.tools, [
      { slug: 'github', status: 'instruction' },
      { slug: 'docs', status: 'granted' },
    ])
  })
})
