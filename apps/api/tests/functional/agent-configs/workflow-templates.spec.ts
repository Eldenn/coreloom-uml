import {
  presetRole,
  ROLE_PRESETS,
  TEAM_LIMITS,
  templateWorkflow,
  WORKFLOW_TEMPLATES,
  type WorkflowGraph,
  type WorkflowNode,
} from '@coreloom-uml/catalog'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { AGENT_ROLES_MAX, WORKFLOW_TEMPLATES_MAX } from '#app/agent-configs/constants/agent-config'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigWorkflow from '#app/agent-configs/models/agent-config-workflow'
import WorkflowTemplate from '#app/agent-configs/models/workflow-template'
import { createTeam, setHead, teamsOf, updateTeam } from '#app/agent-configs/services/agent-teams'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 0, rules: [] }
const EMPTY: WorkflowGraph = { nodes: [], edges: [], notes: [], groups: [] }

function makeUser() {
  return User.create({
    email: `workflow-templates-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
}

function makeConfig(user: User) {
  return AgentConfig.create({
    userId: user.id,
    projectId: null,
    name: 'Storefront',
    targets: ['claude-code'],
    revision: 1,
  })
}

async function setup() {
  const user = await makeUser()
  await updateFlag(FeatureFlagKey.AgentWorkflows, ON, user)
  await updateFlag(FeatureFlagKey.AgentRoles, ON, user)
  return { user, config: await makeConfig(user) }
}

/** The "feature" workflow in a configuration, with its agents and a tool on a step. */
async function withFeature(config: AgentConfig) {
  const template = WORKFLOW_TEMPLATES.find((item) => item.slug === 'feature')
  if (!template) throw new Error('No template feature')
  const { workflow, roles } = templateWorkflow(template, ['pnpm test'])
  for (const role of roles) await config.related('roles').create({ ...role, tools: ['tickets'] })
  const nodes = workflow.graph.nodes.map((node) =>
    node.kind === 'step' ? { ...node, tools: ['tickets'] } : node,
  )
  const graph = { ...workflow.graph, nodes }
  return config.related('workflows').create({ ...workflow, graph })
}

const untooled = (graph: WorkflowGraph) => ({
  ...graph,
  nodes: graph.nodes.map((node) => (node.kind === 'step' ? { ...node, tools: [] } : node)),
})
const namedRoles = (graph: WorkflowGraph) => [
  ...new Set(graph.nodes.flatMap((node) => (node.kind === 'step' && node.role ? node.role : []))),
]

const post = (client: Client, user: User, body: object) =>
  client.post('/workflow-templates').headers(json).loginAs(user).json(body)
const patch = (client: Client, user: User, id: number, body: object) =>
  client.patch(`/workflow-templates/${id}`).headers(json).loginAs(user).json(body)
const use = (client: Client, user: User, configId: number, body: object) =>
  client.post(`/agent-configs/${configId}/workflows`).headers(json).loginAs(user).json(body)

test.group('Workflow templates of an account', (group) => {
  group.each.setup(withDefaultFlags)

  test('answer 404 while the flag is off, and for what is not the caller’s', async ({ client }) => {
    const user = await makeUser()
    const config = await makeConfig(user)
    const workflow = await withFeature(config)
    const template = await WorkflowTemplate.create({
      userId: user.id,
      name: 'Mine',
      description: 'Use it.',
      graph: EMPTY,
      roles: [],
    })
    const all = async (caller: User) => [
      await post(client, caller, { workflowId: workflow.id }),
      await post(client, caller, { templateId: template.id }),
      await patch(client, caller, template.id, { name: 'Other' }),
      await client.delete(`/workflow-templates/${template.id}`).headers(json).loginAs(caller),
    ]
    for (const response of await all(user)) response.assertStatus(404)

    await updateFlag(FeatureFlagKey.AgentWorkflows, ON, user)
    const other = await makeUser()
    for (const response of await all(other)) response.assertStatus(404)
    const body = { templateId: template.id }
    const used = await use(client, other, (await makeConfig(other)).id, body)
    used.assertStatus(404)
  })

  test('saves a workflow with its agents, then uses it in another configuration', async ({
    client,
    assert,
  }) => {
    const { user, config } = await setup()
    const workflow = await withFeature(config)
    const saved = await post(client, user, { workflowId: workflow.id })
    saved.assertStatus(201)
    const { template } = saved.body()
    assert.deepEqual(template.graph, untooled(workflow.graph))
    assert.sameMembers(
      template.roles.map((role: { slug: string }) => role.slug),
      namedRoles(workflow.graph),
    )
    for (const role of template.roles) assert.deepEqual(role.tools, [])
    assert.deepEqual(template.problems, [])

    const elsewhere = await makeConfig(user)
    const used = await use(client, user, elsewhere.id, { templateId: template.id, withRoles: true })
    used.assertStatus(201)
    assert.equal(used.body().workflow.slug, 'feature')
    assert.deepEqual(used.body().workflow.graph, untooled(workflow.graph))
    assert.deepEqual(used.body().workflow.missing, [])
    await elsewhere.load('roles')
    assert.sameMembers(
      elsewhere.roles.map((role) => role.slug),
      namedRoles(workflow.graph),
    )
  })

  test('leaves the workflows made from it alone when it changes', async ({ client, assert }) => {
    const { user, config } = await setup()
    const created = await post(client, user, { builtin: 'feature' })
    const { id, graph } = created.body().template
    const used = await use(client, user, config.id, { templateId: id })
    const changed = await patch(client, user, id, { name: 'Ours', graph: EMPTY })
    changed.assertStatus(200)
    changed.assertBodyContains({ template: { name: 'Ours', graph: EMPTY, roles: [] } })
    const workflow = await AgentConfigWorkflow.findOrFail(used.body().workflow.id)
    assert.equal(workflow.name, 'Feature')
    assert.lengthOf(workflow.graph.nodes, graph.nodes.length)
  })

  test('copies a ready-made one, and runs the repository’s checks once used', async ({
    client,
    assert,
  }) => {
    const { user, config } = await setup()
    const created = await post(client, user, { builtin: 'feature' })
    created.assertStatus(201)
    const { template } = created.body()
    assert.deepEqual(
      template.roles.map((role: { slug: string }) => role.slug),
      namedRoles(template.graph),
    )
    const again = await post(client, user, { templateId: template.id })
    assert.equal(again.body().template.name, `${template.name} 2`)

    const list = await client.get('/workflow-templates').headers(json).loginAs(user)
    assert.deepEqual(
      list.body().own.map((item: { id: number }) => item.id),
      [again.body().template.id, template.id],
    )
    assert.deepEqual(list.body().templates[0].graph, template.graph)

    await config
      .related('readyRules')
      .create({ slot: 'tooling.checks', rule: 'run', value: 'pnpm lint && pnpm test' })
    const used = await use(client, user, config.id, { templateId: template.id })
    assert.deepEqual(used.body().workflow.problems, [])
    ;(await post(client, user, { builtin: 'nope' })).assertStatus(422)
  })

  test('keeps a draft drawn from nothing, whatever its name', async ({ client, assert }) => {
    const { user, config } = await setup()
    const created = await post(client, user, { name: '手順', description: 'Use it.', graph: EMPTY })
    created.assertStatus(201)
    assert.isNotEmpty(created.body().template.problems)
    const used = await use(client, user, config.id, { templateId: created.body().template.id })
    used.assertStatus(201)
    used.assertBodyContains({ workflow: { name: '手順', slug: 'custom' } })
  })

  test('refuses a graph that is not one, and more than it may hold', async ({ client }) => {
    const { user } = await setup()
    const fields = { name: 'Mine', description: 'Use it.' }
    const wrong = await post(client, user, { ...fields, graph: { nodes: 'none' } })
    wrong.assertStatus(422)

    await WorkflowTemplate.createMany(
      Array.from({ length: WORKFLOW_TEMPLATES_MAX }, (_, index) => ({
        userId: user.id,
        name: `Template ${index}`,
        description: 'Use it.',
        graph: EMPTY,
        roles: [],
      })),
    )
    ;(await post(client, user, { ...fields, graph: EMPTY })).assertStatus(422)
  })

  test('is deleted alone, or with its account', async ({ client, assert }) => {
    const { user } = await setup()
    const ids: number[] = []
    for (const builtin of ['feature', 'bug-fix']) {
      ids.push((await post(client, user, { builtin })).body().template.id)
    }
    const removed = await client.delete(`/workflow-templates/${ids[0]}`).headers(json).loginAs(user)
    removed.assertStatus(204)
    assert.lengthOf(await WorkflowTemplate.query().where('user_id', user.id), 1)
    await user.delete()
    assert.lengthOf(await WorkflowTemplate.query().where('user_id', user.id), 0)
  })

  test('keeps a role written for a preset’s name as the configuration holds it', async ({
    client,
    assert,
  }) => {
    const { user, config } = await setup()
    const created = await post(client, user, { builtin: 'feature' })
    const { template } = created.body()
    const preset = ROLE_PRESETS.find((item) => item.slug === template.roles[0].slug)
    if (!preset) throw new Error('No preset')
    await config.related('roles').create({ ...presetRole(preset, []), name: 'Ours' })
    const used = await use(client, user, config.id, { templateId: template.id, withRoles: true })
    used.assertStatus(201)
    await config.load('roles')
    assert.lengthOf(config.roles, template.roles.length)
    assert.exists(config.roles.find((role) => role.name === 'Ours'))
  })
})

test.group('Workflow templates - teams', (group) => {
  group.each.setup(withDefaultFlags)

  const at = { x: 0, y: 0 }
  const step = (id: string, team: string | null, role: string | null = null): WorkflowNode => ({
    id,
    kind: 'step',
    name: id,
    position: at,
    instruction: 'Do it.',
    role,
    team,
    tools: [],
  })
  const graphOf = (...nodes: WorkflowNode[]): WorkflowGraph => ({ ...EMPTY, nodes })
  const stepOf = (graph: WorkflowGraph, id: string) => {
    const node = graph.nodes.find((item) => item.id === id)
    return node?.kind === 'step' ? [node.role, node.team] : null
  }

  async function addRoles(config: AgentConfig, slugs: string[]) {
    for (const slug of slugs) {
      await config.related('roles').create({
        slug,
        name: slug,
        description: slug,
        mission: slug,
        rights: ['read'],
        scope: [],
        forbidden: [],
        done: { commands: [], text: null },
        escalation: null,
        source: null,
        tools: null,
      })
    }
  }
  async function addTeam(config: AgentConfig, user: User, name: string, agents: string[]) {
    const [lead = '', ...members] = agents
    const fields = { name, purpose: 'Builds.', mode: 'parallel' as const, lead, members }
    const outcome = await createTeam(config.id, user, fields)
    if (!('team' in outcome)) throw new Error(JSON.stringify(outcome))
    return outcome.team
  }
  const teamSlugs = async (config: AgentConfig) =>
    (await teamsOf(config)).map(({ team }) => [team.slug, team.lead, ...team.members])

  /** A template whose step `build` is the team's, made from a configuration that has another one. */
  async function withTeam(client: Client) {
    const { user, config } = await setup()
    await updateFlag(FeatureFlagKey.AgentTeams, ON, user)
    await addRoles(config, ['lead', 'a', 'b', 'writer', 'other', 'spare'])
    const { id: teamId } = await addTeam(config, user, 'Dev', ['lead', 'a', 'b'])
    await addTeam(config, user, 'Unused', ['other', 'spare'])
    // Its slug stays `dev`.
    await updateTeam(config.id, teamId, user, { name: 'Development' })
    const { id: workflowId } = await config.related('workflows').create({
      slug: 'feature',
      name: 'Feature',
      description: 'Use it.',
      graph: graphOf(step('build', 'dev'), step('write', null, 'writer')),
    })
    const saved = await post(client, user, { workflowId })
    saved.assertStatus(201)
    return { user, template: saved.body().template, elsewhere: await makeConfig(user) }
  }

  test('keeps the teams its steps name, with their agents, and gives them back', async ({
    client,
    assert,
  }) => {
    const { user, template, elsewhere } = await withTeam(client)
    const slugs = (items: { slug: string }[]) => items.map((item) => item.slug)
    assert.deepEqual(slugs(template.teams), ['dev'])
    assert.deepEqual(slugs(template.roles), ['lead', 'a', 'b', 'writer'])

    const body = { templateId: template.id, withRoles: true }
    for (const _ of [1, 2]) {
      const used = await use(client, user, elsewhere.id, body)
      used.assertStatus(201)
      assert.deepEqual(stepOf(used.body().workflow.graph, 'build'), [null, 'dev'])
      assert.deepEqual(used.body().workflow.missing, [])
      assert.deepEqual(used.body().ledInstead, [])
    }
    assert.deepEqual(await teamSlugs(elsewhere), [['dev', 'lead', 'a', 'b']])
    assert.equal((await teamsOf(elsewhere))[0]?.team.name, 'Development')

    const changed = await patch(client, user, template.id, {
      graph: graphOf(step('write', null, 'writer')),
    })
    assert.deepEqual(changed.body().template.teams, [])
    assert.deepEqual(slugs(changed.body().template.roles), ['writer'])
  })

  test('uses a team of that slug as the configuration holds it, even incomplete', async ({
    client,
    assert,
  }) => {
    const { user, template, elsewhere } = await withTeam(client)
    await addRoles(elsewhere, ['boss', 'helper'])
    await addTeam(elsewhere, user, 'Dev', ['boss', 'helper'])
    await elsewhere.related('roles').query().where('slug', 'boss').delete()

    const body = { templateId: template.id, withRoles: true }
    const { workflow } = (await use(client, user, elsewhere.id, body)).body()
    assert.deepEqual(stepOf(workflow.graph, 'build'), [null, 'dev'])
    assert.deepEqual(workflow.missing, [{ nodeId: 'build', kind: 'team', slug: 'dev' }])
    assert.deepEqual(await teamSlugs(elsewhere), [['dev', null, 'helper']])
  })

  test('gives the step to the lead when the team cannot be made', async ({ client, assert }) => {
    const { user, template, elsewhere } = await withTeam(client)
    await addRoles(elsewhere, ['a', 'boss'])
    await addTeam(elsewhere, user, 'Taken', ['boss', 'a'])
    const body = { templateId: template.id, withRoles: true }
    const taken = (await use(client, user, elsewhere.id, body)).body()
    assert.deepEqual(stepOf(taken.workflow.graph, 'build'), ['lead', null])
    assert.deepEqual(taken.ledInstead, ['Development'])
    assert.lengthOf(await teamSlugs(elsewhere), 1)

    const third = await makeConfig(user)
    await addRoles(third, ['b'])
    await setHead(third.id, user, 'b')
    assert.deepEqual((await use(client, user, third.id, body)).body().ledInstead, ['Development'])

    await updateFlag(FeatureFlagKey.AgentTeams, OFF, user)
    const fourth = await makeConfig(user)
    const off = (await use(client, user, fourth.id, body)).body()
    assert.deepEqual(stepOf(off.workflow.graph, 'build'), ['lead', null])
    assert.deepEqual(off.ledInstead, ['Development'])
    assert.deepEqual(await teamSlugs(fourth), [])
  })

  test('without its agents, the step goes to the lead the configuration has, or to nobody', async ({
    client,
    assert,
  }) => {
    const { user, template, elsewhere } = await withTeam(client)
    const body = { templateId: template.id }
    const none = (await use(client, user, elsewhere.id, body)).body()
    assert.deepEqual(stepOf(none.workflow.graph, 'build'), [null, null])
    assert.deepEqual(none.ledInstead, [])
    await addRoles(elsewhere, ['lead'])
    const led = (await use(client, user, elsewhere.id, body)).body()
    assert.deepEqual(stepOf(led.workflow.graph, 'build'), ['lead', null])
    assert.deepEqual(led.ledInstead, ['Development'])
  })

  test('refuses more agents or teams than a configuration holds, and writes nothing', async ({
    client,
    assert,
  }) => {
    const { user, template, elsewhere } = await withTeam(client)
    await elsewhere.related('teams').createMany(
      Array.from({ length: TEAM_LIMITS.perConfig }, (_, index) => ({
        slug: `t-${index}`,
        name: 'T',
        purpose: 'T',
        mode: 'parallel' as const,
      })),
    )
    const body = { templateId: template.id, withRoles: true }
    ;(await use(client, user, elsewhere.id, body)).assertStatus(422)
    await elsewhere.load('roles')
    assert.lengthOf(elsewhere.roles, 0)

    const full = await makeConfig(user)
    await addRoles(
      full,
      Array.from({ length: AGENT_ROLES_MAX }, (_, index) => `r-${index}`),
    )
    ;(await use(client, user, full.id, body)).assertStatus(422)
    assert.deepEqual(await teamSlugs(full), [])
    assert.lengthOf(await full.related('workflows').query(), 0)
  })
})
