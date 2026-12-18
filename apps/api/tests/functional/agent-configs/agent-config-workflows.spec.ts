import {
  type AgentContextFile,
  MARKER_PREFIX,
  presetRole,
  ROLE_PRESETS,
  templateWorkflow,
  WORKFLOW_LIMITS,
  WORKFLOW_TEMPLATES,
  type Workflow,
  type WorkflowGraph,
} from '@coreloom-uml/catalog'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigGeneration from '#app/agent-configs/models/agent-config-generation'
import AgentConfigWorkflow from '#app/agent-configs/models/agent-config-workflow'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 0, rules: [] }

function fromTemplate(slug: string, checks: string[] = ['pnpm test']): Workflow {
  const template = WORKFLOW_TEMPLATES.find((item) => item.slug === slug)
  if (!template) throw new Error(`No template ${slug}`)
  return templateWorkflow(template, checks).workflow
}

/** A lone start: a draft with every text still empty. */
const DRAFT: Workflow = {
  slug: 'draft',
  name: 'Draft',
  description: 'Use later.',
  graph: {
    nodes: [
      { id: 'start', kind: 'start', name: '', position: { x: 0, y: 0 }, trigger: '', tool: null },
    ],
    edges: [],
    notes: [{ id: 'n', position: { x: 0, y: 0 }, width: 10, height: 10, text: '', color: null }],
    groups: [],
  },
}

function makeUser() {
  return User.create({
    email: `agent-workflows-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
}

function makeConfig(user: User) {
  return AgentConfig.create({
    userId: user.id,
    name: 'Storefront',
    targets: ['claude-code'],
    revision: 1,
  })
}

async function setup({ flag = true, roles = true, checks = true } = {}) {
  const user = await makeUser()
  if (flag) await updateFlag(FeatureFlagKey.AgentWorkflows, ON, user)
  if (roles) await updateFlag(FeatureFlagKey.AgentRoles, ON, user)
  const config = await makeConfig(user)
  if (checks) {
    await config
      .related('readyRules')
      .create({ slot: 'tooling.checks', rule: 'run', value: 'pnpm lint && pnpm test' })
  }
  return { user, config }
}

const post = (client: Client, user: User, configId: number, body: object) =>
  client.post(`/agent-configs/${configId}/workflows`).headers(json).loginAs(user).json(body)
const patch = (client: Client, user: User, workflow: AgentConfigWorkflow, body: object) =>
  client
    .patch(`/agent-configs/${workflow.agentConfigId}/workflows/${workflow.id}`)
    .headers(json)
    .loginAs(user)
    .json(body)
const revisionOf = async (configId: number) => (await AgentConfig.findOrFail(configId)).revision

const steps = (graph: WorkflowGraph) => graph.nodes.filter((node) => node.kind === 'step')
const commands = (graph: WorkflowGraph) =>
  graph.nodes.flatMap((node) =>
    node.kind === 'gate' && node.check.kind === 'command' ? [node.check.command] : [],
  )

test.group('Agent configs - workflows storage', (group) => {
  group.each.setup(withDefaultFlags)

  test('stores a workflow and reads it back as written', async ({ assert }) => {
    const { config } = await setup()
    const { id } = await config.related('workflows').create(fromTemplate('bmad'))
    const stored = await AgentConfigWorkflow.findOrFail(id)
    assert.deepEqual(stored.toWorkflow(), fromTemplate('bmad'))
  })

  test('refuses two workflows with one slug in a configuration', async ({ assert }) => {
    const { config } = await setup()
    await config.related('workflows').create(fromTemplate('feature'))
    await assert.rejects(() => config.related('workflows').create(fromTemplate('feature')))
  })

  test('deletes the workflows with their configuration', async ({ assert }) => {
    const { config } = await setup()
    await config.related('workflows').create(fromTemplate('feature'))
    await config.delete()
    assert.lengthOf(await AgentConfigWorkflow.query().where('agent_config_id', config.id), 0)
  })
})

test.group('Agent configs - workflow routes', (group) => {
  group.each.setup(withDefaultFlags)

  test('answer 404 while the flag is off, and for what is not the caller’s', async ({ client }) => {
    const { user, config } = await setup({ flag: false })
    const workflow = await config.related('workflows').create(fromTemplate('feature'))
    const path = `/agent-configs/${config.id}/workflows/${workflow.id}`
    const all = async (caller: User) => [
      await post(client, caller, config.id, DRAFT),
      await patch(client, caller, workflow, { name: 'Other' }),
      await client.delete(path).headers(json).loginAs(caller),
    ]
    for (const response of await all(user)) response.assertStatus(404)
    const list = await client.get('/workflow-templates').headers(json).loginAs(user)
    list.assertStatus(404)

    await updateFlag(FeatureFlagKey.AgentWorkflows, ON, user)
    for (const response of await all(await makeUser())) response.assertStatus(404)
    const elsewhere = await makeConfig(user)
    const other = await client
      .delete(`/agent-configs/${elsewhere.id}/workflows/${workflow.id}`)
      .headers(json)
      .loginAs(user)
    other.assertStatus(404)
  })

  test('lists the templates with the agents they bring', async ({ client, assert }) => {
    const { user } = await setup()
    const response = await client.get('/workflow-templates').headers(json).loginAs(user)
    response.assertStatus(200)
    const { templates } = response.body()
    assert.lengthOf(templates, WORKFLOW_TEMPLATES.length)
    const bmad = templates.find((item: { slug: string }) => item.slug === 'bmad')
    assert.equal(bmad.source.name, 'BMad Method')
    assert.equal(bmad.steps, steps(fromTemplate('bmad').graph).length)
    assert.includeDeepMembers(bmad.roles, [{ slug: 'code-reviewer', name: 'Code Reviewer' }])
  })

  test("creates from a template with the repository's checks", async ({ client, assert }) => {
    const { user, config } = await setup()
    const response = await post(client, user, config.id, { template: 'bug-fix' })
    response.assertStatus(201)
    const { workflow } = response.body()
    assert.equal(workflow.slug, 'bug-fix')
    assert.deepEqual(workflow.problems, [])
    assert.deepEqual(commands(workflow.graph), ['pnpm test'])
    assert.equal(await revisionOf(config.id), 2)

    const unknown = await post(client, user, config.id, { template: 'nope' })
    unknown.assertStatus(422)
  })

  test('creates from a template without any check, and says what is missing', async ({
    client,
    assert,
  }) => {
    const { user, config } = await setup({ checks: false })
    const response = await post(client, user, config.id, { template: 'bug-fix' })
    response.assertStatus(201)
    assert.equal(response.body().workflow.problems[0].code, 'invalid_command')
    assert.deepEqual(commands(response.body().workflow.graph), [''])
  })

  test('a template used twice takes another slug and name', async ({ client, assert }) => {
    const { user, config } = await setup()
    for (const [slug, name] of [
      ['feature', 'Feature'],
      ['feature-2', 'Feature 2'],
      ['feature-3', 'Feature 3'],
    ]) {
      const response = await post(client, user, config.id, { template: 'feature' })
      response.assertStatus(201)
      assert.containsSubset(response.body().workflow, { slug, name })
    }
  })

  test("adds the template's agents, and keeps those already there", async ({ client, assert }) => {
    const { user, config } = await setup()
    const preset = ROLE_PRESETS.find((item) => item.slug === 'code-reviewer')
    if (!preset) throw new Error('No code-reviewer')
    await config.related('roles').create({ ...presetRole(preset, []), name: 'My reviewer' })

    const response = await post(client, user, config.id, { template: 'bmad', withRoles: true })
    response.assertStatus(201)
    const { workflow } = response.body()
    assert.deepEqual(workflow.missing, [])
    assert.isTrue(steps(workflow.graph).every((step) => step.role !== null))

    const roles = await config.related('roles').query()
    assert.sameMembers(
      roles.map((role) => role.slug),
      [...new Set(steps(workflow.graph).map((step) => step.role))],
    )
    assert.equal(roles.find((role) => role.slug === 'code-reviewer')?.name, 'My reviewer')
  })

  test('without its agents, a step keeps only an agent the configuration has', async ({
    client,
    assert,
  }) => {
    const { user, config } = await setup()
    const response = await post(client, user, config.id, { template: 'bmad' })
    response.assertStatus(201)
    assert.deepEqual(response.body().workflow.missing, [])
    assert.isTrue(
      steps(response.body().workflow.graph).every((step: { role: unknown }) => step.role === null),
    )
    assert.lengthOf(await config.related('roles').query(), 0)
  })

  test('adds no agent while roles are off', async ({ client, assert }) => {
    const { user, config } = await setup({ roles: false })
    const response = await post(client, user, config.id, { template: 'bmad', withRoles: true })
    response.assertStatus(422)
    assert.lengthOf(await config.related('workflows').query(), 0)
  })

  test('saves a draft whose texts are still empty', async ({ client, assert }) => {
    const { user, config } = await setup()
    const response = await post(client, user, config.id, DRAFT)
    response.assertStatus(201)
    const { id, problems, missing, createdAt, updatedAt, ...workflow } = response.body().workflow
    assert.deepEqual(workflow, DRAFT)
    assert.includeMembers(
      problems.map((problem: { code: string }) => problem.code),
      ['no_end', 'output_unconnected', 'empty_text'],
    )
  })

  test('refuses what is not a workflow, a marker, a taken slug and one too many', async ({
    client,
    assert,
  }) => {
    const { user, config } = await setup()
    const [start] = DRAFT.graph.nodes
    const unknownKind = { ...DRAFT, graph: { ...DRAFT.graph, nodes: [{ ...start, kind: 'x' }] } }
    const refused = await post(client, user, config.id, unknownKind)
    refused.assertStatus(422)
    assert.equal(refused.body().error.message, 'Invalid workflow')

    const marker = {
      ...DRAFT,
      graph: { ...DRAFT.graph, nodes: [{ ...start, trigger: `${MARKER_PREFIX}:begin` }] },
    }
    ;(await post(client, user, config.id, marker)).assertStatus(422)

    ;(await post(client, user, config.id, DRAFT)).assertStatus(201)
    ;(await post(client, user, config.id, DRAFT)).assertStatus(409)
    for (let index = 2; index <= WORKFLOW_LIMITS.perConfig; index += 1) {
      const next = await post(client, user, config.id, { ...DRAFT, slug: `draft-${index}` })
      next.assertStatus(201)
    }
    ;(await post(client, user, config.id, { ...DRAFT, slug: 'eleventh' })).assertStatus(422)
  })

  test('a workflow stored before teams reads as given to none and is not changed by a move', async ({
    client,
    assert,
  }) => {
    const { user, config } = await setup()
    const { id } = await config.related('workflows').create(fromTemplate('feature'))
    const { graph } = await AgentConfigWorkflow.findOrFail(id)
    const old = {
      ...graph,
      nodes: graph.nodes.map((node) => ({ ...node, team: undefined })),
    }
    await AgentConfigWorkflow.query()
      .where('id', id)
      .update({ graph: JSON.stringify(old) })

    const workflow = await AgentConfigWorkflow.findOrFail(id)
    assert.isTrue(steps(workflow.graph).every((step) => step.team === null))
    const moved = {
      ...old,
      nodes: old.nodes.map((node) => ({ ...node, position: { x: 7, y: 7 } })),
    }
    ;(await patch(client, user, workflow, { graph: moved })).assertStatus(200)
    assert.equal(await revisionOf(config.id), 1)
  })

  test('a moved node does not bump the revision, another text does', async ({ client, assert }) => {
    const { user, config } = await setup()
    const workflow = await config.related('workflows').create(fromTemplate('feature'))
    const { graph } = workflow
    const moved = {
      ...graph,
      nodes: graph.nodes.map((node) => ({ ...node, position: { x: 7, y: 7 } })),
    }
    ;(await patch(client, user, workflow, { graph: moved })).assertStatus(200)
    await workflow.refresh()
    assert.equal(workflow.graph.nodes[0].position.x, 7)
    assert.equal(await revisionOf(config.id), 1)

    const edited = {
      ...moved,
      nodes: moved.nodes.map((node) =>
        node.kind === 'step' ? { ...node, instruction: 'Something else.' } : node,
      ),
    }
    const response = await patch(client, user, workflow, { graph: edited })
    response.assertStatus(200)
    assert.equal(response.body().workflow.name, 'Feature')
    assert.equal(await revisionOf(config.id), 2)
  })

  test('renaming to a taken slug is a conflict', async ({ client }) => {
    const { user, config } = await setup()
    await config.related('workflows').create(fromTemplate('feature'))
    const other = await config.related('workflows').create(fromTemplate('bug-fix'))
    ;(await patch(client, user, other, { slug: 'feature' })).assertStatus(409)
  })

  test('marks the role a step lost', async ({ client, assert }) => {
    const { user, config } = await setup()
    await post(client, user, config.id, { template: 'feature', withRoles: true })
    const role = await config.related('roles').query().where('slug', 'code-reviewer').firstOrFail()
    const removed = await client
      .delete(`/agent-configs/${config.id}/roles/${role.id}`)
      .headers(json)
      .loginAs(user)
    removed.assertStatus(204)

    const shown = await client.get(`/agent-configs/${config.id}`).headers(json).loginAs(user)
    assert.deepEqual(shown.body().config.workflows[0].missing, [
      { nodeId: 'review', kind: 'role', slug: 'code-reviewer' },
    ])
  })

  test('deletes a workflow and bumps the revision', async ({ client, assert }) => {
    const { user, config } = await setup()
    const workflow = await config.related('workflows').create(fromTemplate('feature'))
    const response = await client
      .delete(`/agent-configs/${config.id}/workflows/${workflow.id}`)
      .headers(json)
      .loginAs(user)
    response.assertStatus(204)
    assert.isNull(await AgentConfigWorkflow.find(workflow.id))
    assert.equal(await revisionOf(config.id), 2)
  })
})

test.group('Agent configs - workflows in generations', (group) => {
  group.each.setup(withDefaultFlags)
  const SKILL = '.claude/skills/workflow-feature/SKILL.md'

  test("a generation holds the workflow's skill, and an edit makes it stale", async ({
    client,
    assert,
  }) => {
    const { user, config } = await setup()
    const workflow = await config.related('workflows').create(fromTemplate('feature'))
    const generated = await client
      .post(`/agent-configs/${config.id}/generations`)
      .headers(json)
      .loginAs(user)
    generated.assertStatus(201)
    const files: AgentContextFile[] = generated.body().generations[0].files
    assert.equal(files.find((file) => file.path === SKILL)?.kind, 'role')

    const nodes = workflow.graph.nodes.map((node) =>
      node.kind === 'step' ? { ...node, instruction: 'Something else.' } : node,
    )
    const edited = await patch(client, user, workflow, { graph: { ...workflow.graph, nodes } })
    assert.isTrue(edited.body().impacts[0].impact.stale)
    assert.deepInclude(edited.body().impacts[0].impact.files, {
      path: SKILL,
      sections: [],
      change: 'modified',
    })
  })

  test('a draft is not generated', async ({ client, assert }) => {
    const { user, config } = await setup()
    await config.related('workflows').create(DRAFT)
    const generated = await client
      .post(`/agent-configs/${config.id}/generations`)
      .headers(json)
      .loginAs(user)
    generated.assertStatus(201)
    const generation = await AgentConfigGeneration.findByOrFail('agent_config_id', config.id)
    assert.notProperty(generation.inputs, 'workflows')
    assert.isFalse(generation.files.some((file) => file.path.endsWith('SKILL.md')))
  })
})

test.group('Agent configs - workflows merged', (group) => {
  group.each.setup(withDefaultFlags)

  const merge = (client: Client, user: User, body: object) =>
    client.post('/agent-configs/merge').headers(json).loginAs(user).json(body)

  test('equal workflows become one, different ones with one slug are a conflict', async ({
    client,
    assert,
  }) => {
    const { user, config } = await setup()
    const other = await makeConfig(user)
    const feature = fromTemplate('feature')
    const moved: Workflow = {
      ...feature,
      graph: {
        ...feature.graph,
        nodes: feature.graph.nodes.map((node) => ({ ...node, position: { x: 1, y: 1 } })),
      },
    }
    await config.related('workflows').createMany([feature, fromTemplate('bug-fix')])
    await other.related('workflows').createMany([moved, fromTemplate('bug-fix', ['make test'])])

    const body = { name: 'Merged', sourceIds: [config.id, other.id] }
    const asked = await merge(client, user, body)
    asked.assertStatus(200)
    const { description } = fromTemplate('bug-fix')
    assert.deepEqual(asked.body().conflicts.workflows, [
      {
        slug: 'bug-fix',
        options: [
          { sourceId: config.id, name: 'Bug fix', description },
          { sourceId: other.id, name: 'Bug fix', description },
        ],
      },
    ])

    const merged = await merge(client, user, {
      ...body,
      choices: { workflows: [{ slug: 'bug-fix', sourceId: other.id }] },
    })
    merged.assertStatus(201)
    const { workflows } = merged.body().config
    assert.deepEqual(
      workflows.map((item: Workflow) => item.slug),
      ['feature', 'bug-fix'],
    )
    assert.deepEqual(commands(workflows[1].graph), ['make test'])
  })

  test('a merge carries no tool, so its workflows name none', async ({ client, assert }) => {
    const { user, config } = await setup()
    const other = await makeConfig(user)
    const feature = fromTemplate('feature')
    const named: Workflow = {
      ...feature,
      graph: {
        ...feature.graph,
        nodes: feature.graph.nodes.map((node) =>
          node.kind === 'step' ? { ...node, tools: ['linear'] } : node,
        ),
      },
    }
    await config.related('workflows').createMany([named])
    const merged = await merge(client, user, { name: 'M', sourceIds: [config.id, other.id] })
    merged.assertStatus(201)
    const [workflow] = merged.body().config.workflows
    assert.deepEqual(
      workflow.missing.filter((item: { kind: string }) => item.kind === 'tool'),
      [],
    )
  })

  test('refuses more workflows than a configuration holds', async ({ client }) => {
    const { user, config } = await setup()
    const other = await makeConfig(user)
    const drafts = (prefix: string) =>
      Array.from({ length: 6 }, (_, index) => ({ ...DRAFT, slug: `${prefix}-${index}` }))
    await config.related('workflows').createMany(drafts('a'))
    await other.related('workflows').createMany(drafts('b'))
    const refused = await merge(client, user, { name: 'M', sourceIds: [config.id, other.id] })
    refused.assertStatus(422)
  })

  test('leaves them out while the flag is off', async ({ client, assert }) => {
    const { user, config } = await setup()
    const other = await makeConfig(user)
    await config.related('workflows').create(fromTemplate('feature'))
    await updateFlag(FeatureFlagKey.AgentWorkflows, OFF, user)
    const merged = await merge(client, user, { name: 'M', sourceIds: [config.id, other.id] })
    merged.assertStatus(201)
    assert.deepEqual(merged.body().config.workflows, [])
  })
})
