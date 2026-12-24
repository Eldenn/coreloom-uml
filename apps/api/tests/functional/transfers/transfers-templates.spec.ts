import { type Role, type Team, templateWorkflow, WORKFLOW_TEMPLATES } from '@coreloom-uml/catalog'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { WORKFLOW_TEMPLATES_MAX } from '#app/agent-configs/constants/agent-config'
import AgentConfig from '#app/agent-configs/models/agent-config'
import WorkflowTemplate from '#app/agent-configs/models/workflow-template'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { json, ON } from '#tests/helpers/model-views'

type Client = TestContext['client']

const OFF = { enabled: false, rollout: 0, rules: [] }
const FLAGS = [FeatureFlagKey.AgentWorkflows, FeatureFlagKey.AgentRoles, FeatureFlagKey.AgentTeams]
const role = (slug: string): Role => ({
  slug,
  name: slug,
  description: 'Reads changes.',
  mission: 'Review every change before it is merged.',
  rights: ['read'],
  scope: [],
  forbidden: [],
  done: { commands: [], text: null },
  escalation: null,
  source: null,
  tools: null,
})
const TEAM: Team = {
  slug: 'core',
  name: 'Core',
  purpose: 'Builds.',
  mode: 'parallel',
  lead: 'lead',
  members: ['dev'],
}

function makeUser() {
  return User.create({
    email: `transfers-templates-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
}

/** Two templates: a ready-made one with its roles, and one whose first step is a team's. */
async function setup() {
  const user = await makeUser()
  for (const flag of FLAGS) await updateFlag(flag, ON, user)
  const { workflow, roles } = templateWorkflow(WORKFLOW_TEMPLATES[0], ['pnpm test'])
  const { name, description, graph } = workflow
  const plainOne = await WorkflowTemplate.create({
    userId: user.id,
    name,
    description,
    graph,
    roles,
    teams: [],
  })
  const first = graph.nodes.find((node) => node.kind === 'step')
  const withTeam = await WorkflowTemplate.create({
    userId: user.id,
    name: 'With a team',
    description,
    graph: {
      ...graph,
      nodes: graph.nodes.map((node) => {
        if (node.kind !== 'step') return node
        return node === first
          ? { ...node, role: null, team: TEAM.slug }
          : { ...node, role: null, team: null }
      }),
    },
    roles: [role('lead'), role('dev')],
    teams: [TEAM],
  })
  return { user, templates: [plainOne, withTeam] }
}

const exportOf = async (client: Client, user: User, body: object = {}) => {
  const response = await client.post('/exports').headers(json).loginAs(user).json(body)
  response.assertStatus(200)
  return response.body()
}

function upload(client: Client, user: User, bundle: unknown) {
  return client
    .post('/imports')
    .headers(json)
    .loginAs(user)
    .file('file', Buffer.from(JSON.stringify(bundle)), { filename: 'export.json' })
}

const held = async (user: User) =>
  (await WorkflowTemplate.query().where('userId', user.id).orderBy('id')).map(
    ({ name, description, graph, roles, teams }) => ({ name, description, graph, roles, teams }),
  )

test.group('Export and import - workflow templates', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('go whole to another account, their names kept apart from its own', async ({
    client,
    assert,
  }) => {
    const { user } = await setup()
    const bundle = await exportOf(client, user)
    assert.deepEqual(bundle.workflowTemplates, JSON.parse(JSON.stringify(await held(user))))

    const reader = await makeUser()
    const imported = await upload(client, reader, bundle)
    imported.assertStatus(201)
    assert.equal(imported.body().imported.workflowTemplates, 2)
    assert.equal(imported.body().imported.skipped.workflowTemplates, 0)
    assert.deepEqual(await held(reader), await held(user))
    assert.deepEqual((await exportOf(client, reader)).workflowTemplates, bundle.workflowTemplates)

    ;(await upload(client, reader, bundle)).assertStatus(201)
    assert.deepEqual(
      (await held(reader)).slice(2).map((template) => template.name),
      (await held(user)).map((template) => `${template.name} 2`),
    )
  })

  test('only those named come, and none of another account', async ({ client, assert }) => {
    const { user, templates } = await setup()
    const names = async (caller: User, workflowTemplateIds: number[]) =>
      (await exportOf(client, caller, { workflowTemplateIds })).workflowTemplates.map(
        (template: { name: string }) => template.name,
      )
    assert.deepEqual(await names(user, [templates[1].id]), ['With a team'])
    assert.deepEqual(await names(user, []), [])
    assert.deepEqual(await names(await makeUser(), [templates[1].id]), [])
  })

  test('name no tool, in a role or a step', async ({ client, assert }) => {
    const { user } = await setup()
    const bundle = await exportOf(client, user)
    const [template] = bundle.workflowTemplates
    template.roles = template.roles.map((item: Role) => ({ ...item, tools: ['linear'] }))
    for (const node of template.graph.nodes) if (node.kind === 'step') node.tools = ['linear']
    const reader = await makeUser()
    ;(await upload(client, reader, bundle)).assertStatus(201)
    assert.notInclude(JSON.stringify(await held(reader)), 'linear')
  })

  test('stay out, both ways, while the workflows flag is off', async ({ client, assert }) => {
    const { user } = await setup()
    const bundle = await exportOf(client, user)
    await updateFlag(FeatureFlagKey.AgentWorkflows, OFF, user)
    assert.deepEqual((await exportOf(client, user)).workflowTemplates, [])
    const reader = await makeUser()
    const imported = await upload(client, reader, bundle)
    imported.assertStatus(201)
    assert.equal(imported.body().imported.workflowTemplates, 0)
    assert.equal(imported.body().imported.skipped.workflowTemplates, 2)
    assert.lengthOf(await held(reader), 0)
  })

  test('come without their teams while the teams flag is off', async ({ client, assert }) => {
    const { user } = await setup()
    const bundle = await exportOf(client, user)
    await updateFlag(FeatureFlagKey.AgentTeams, OFF, user)
    for (const template of (await exportOf(client, user)).workflowTemplates)
      assert.deepEqual(template.teams, [])
    const reader = await makeUser()
    const imported = await upload(client, reader, bundle)
    imported.assertStatus(201)
    assert.equal(imported.body().imported.skipped.teams, 1)
    assert.deepEqual((await held(reader))[1].teams, [])
  })

  test('a file from before they were exported still imports', async ({ client, assert }) => {
    const { user } = await setup()
    await AgentConfig.create({ userId: user.id, name: 'Loose', targets: ['generic'], revision: 1 })
    const { workflowTemplates: _templates, ...older } = await exportOf(client, user)
    const reader = await makeUser()
    const imported = await upload(client, reader, older)
    imported.assertStatus(201)
    assert.equal(imported.body().imported.agentConfigs, 1)
    assert.equal(imported.body().imported.workflowTemplates, 0)
  })

  test('refuse the file when one is not valid, and nothing of it is kept', async ({
    client,
    assert,
  }) => {
    const { user } = await setup()
    await AgentConfig.create({ userId: user.id, name: 'Loose', targets: ['generic'], revision: 1 })
    const bundle = await exportOf(client, user)
    const [first, withTeam] = bundle.workflowTemplates
    const [lead, dev] = withTeam.roles
    for (const [name, change] of [
      ['unknown member', { teams: [{ ...TEAM, members: ['ghost'] }] }],
      ['team without a member', { teams: [{ ...TEAM, members: [] }] }],
      ['team without a lead', { teams: [{ ...TEAM, lead: null }] }],
      [
        'role with a folder outside the repository',
        { roles: [{ ...lead, scope: ['../out'] }, dev] },
      ],
      ['two roles with one slug', { roles: [lead, dev, dev] }],
      ['graph', { graph: { nodes: 'none' } }],
    ] as const) {
      const reader = await makeUser()
      const file = { ...bundle, workflowTemplates: [first, { ...withTeam, ...change }] }
      const refused = await upload(client, reader, file)
      assert.equal(refused.status(), 422, name)
      // The shape alone is checked before any name is read.
      if (name !== 'team without a lead')
        assert.include(refused.body().error.message, 'With a team', name)
      assert.lengthOf(await held(reader), 0, name)
      assert.lengthOf(await AgentConfig.query().where('userId', reader.id), 0, name)
    }
  })

  test('refuse the file past the limit of the account', async ({ client, assert }) => {
    const { user } = await setup()
    const bundle = await exportOf(client, user)
    const reader = await makeUser()
    const [template] = bundle.workflowTemplates
    const many = (count: number) => ({
      ...bundle,
      workflowTemplates: Array.from({ length: count }, () => template),
    })
    ;(await upload(client, reader, many(WORKFLOW_TEMPLATES_MAX))).assertStatus(201)
    const refused = await upload(client, reader, many(1))
    refused.assertStatus(422)
    assert.include(refused.body().error.message, template.name)
    assert.lengthOf(await held(reader), WORKFLOW_TEMPLATES_MAX)
  })
})
