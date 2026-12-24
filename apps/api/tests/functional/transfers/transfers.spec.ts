import {
  BUILTIN_TOOLS,
  MARKER_PREFIX,
  type Role,
  RULE_PACKS,
  ruleSections,
  templateWorkflow,
  WORKFLOW_TEMPLATES,
  type Workflow,
} from '@coreloom-uml/catalog'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import type { UmlSpec } from '@coreloom-uml/uml'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigTool from '#app/agent-configs/models/agent-config-tool'
import { createTeam, setHead, teamsOf } from '#app/agent-configs/services/agent-teams'
import Architecture from '#app/architectures/models/architecture'
import Decision from '#app/decisions/models/decision'
import { withLinks } from '#app/decisions/services/decision-writes'
import Diagram from '#app/diagrams/models/diagram'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import Milestone from '#app/milestones/models/milestone'
import Project from '#app/projects/models/project'
import Requirement from '#app/requirements/models/requirement'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 0, rules: [] }
const ORDER: UmlSpec = { kind: 'class', classes: [{ id: 'Order' }], relations: [] }
const GROUP = RULE_PACKS[0].groups.find((group) => group.rules.some((rule) => !rule.input))
const READY = GROUP?.rules.find((rule) => !rule.input)
const ROLE: Role = {
  slug: 'reviewer',
  name: 'Reviewer',
  description: 'Reads changes.',
  mission: 'Review every change before it is merged.',
  rights: ['read'],
  scope: [],
  forbidden: [],
  done: { commands: [], text: null },
  escalation: null,
  source: null,
  tools: null,
}

function makeUser() {
  return User.create({
    email: `transfers-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
}

/** A project holding one of everything an export carries, and one architecture outside it. */
async function setup() {
  const user = await makeUser()
  await updateFlag(FeatureFlagKey.DesignRecords, ON, user)
  await updateFlag(FeatureFlagKey.AgentRoles, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: 'A shop' })
  const architecture = await Architecture.create({
    userId: user.id,
    projectId: project.id,
    title: 'Shop',
    visibility: 'public',
    shareToken: 'secret-share-token',
  })
  const diagram = await Diagram.create({
    architectureId: architecture.id,
    title: 'Domain',
    kind: 'class',
    format: 'mermaid',
    content: ORDER,
    position: 0,
    version: 4,
  })
  const kept = { title: 'Domain', kind: 'class', format: 'mermaid', content: ORDER } as const
  await Milestone.create({
    architectureId: architecture.id,
    userId: user.id,
    name: 'In production',
    diagrams: [
      { ...kept, diagramId: diagram.id, position: 0 },
      { ...kept, diagramId: diagram.id + 1000, title: 'Gone', position: 1 },
    ],
    diagramCount: 2,
  })
  const requirement = await Requirement.create({
    projectId: project.id,
    userId: user.id,
    category: 'availability',
    priority: 'must',
    statement: 'Checkout stays up.',
    measure: null,
  })
  const base = {
    projectId: project.id,
    userId: user.id,
    options: [{ name: 'Queue', pros: null, cons: null }],
    chosen: 'Queue',
  }
  const current = await Decision.create({ ...base, title: 'Queue the mail', status: 'accepted' })
  await current.related('requirements').attach([requirement.id])
  await current.related('diagrams').attach([diagram.id])
  await current
    .related('parts')
    .create({ diagramId: diagram.id, type: 'element', label: 'class Order' })
  await Decision.create({
    ...base,
    title: 'Call the mail provider',
    status: 'superseded',
    supersededById: current.id,
  })

  const config = await AgentConfig.create({
    userId: user.id,
    name: 'Shop conventions',
    targets: ['generic'],
    notes: 'Mind the cart.',
    revision: 7,
  })
  await config.related('rules').create({
    section: ruleSections(RULE_PACKS)[0],
    text: 'Never log a card number.',
    source: 'manual',
    position: 0,
  })
  if (GROUP && READY) {
    await config.related('readyRules').create({ slot: GROUP.slot, rule: READY.id, value: null })
  }
  await config.related('roles').create(ROLE)
  await project.merge({ agentConfigId: config.id }).save()

  const alone = await Architecture.create({
    userId: user.id,
    projectId: null,
    title: 'Sketch',
    visibility: 'private',
  })
  await Diagram.create({
    architectureId: alone.id,
    title: 'Context',
    kind: 'c4',
    format: 'mermaid',
    content: null,
    position: 0,
    version: 1,
  })
  return { user, project, architecture, alone }
}

function upload(client: Client, user: User, bundle: unknown) {
  return client
    .post('/imports')
    .headers(json)
    .loginAs(user)
    .file('file', Buffer.from(JSON.stringify(bundle)), { filename: 'export.json' })
}

test.group('Export and import', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('a file exported from one account is imported whole into another', async ({
    client,
    assert,
  }) => {
    const { user } = await setup()
    const exported = await client.post('/exports').headers(json).loginAs(user).json({})
    exported.assertStatus(200)
    const bundle = exported.body()
    assert.lengthOf(bundle.projects, 1)
    assert.lengthOf(bundle.architectures, 1)
    assert.notInclude(JSON.stringify(bundle), 'secret-share-token')

    const other = await makeUser()
    const imported = await upload(client, other, bundle)
    imported.assertStatus(201)
    assert.deepEqual(imported.body().imported, {
      projects: 1,
      architectures: 2,
      agentConfigs: 1,
      workflowTemplates: 0,
      skipped: {
        skills: [],
        designRecords: 0,
        roles: 0,
        teams: 0,
        workflows: 0,
        workflowTemplates: 0,
        model: 0,
        codeLinks: 0,
      },
    })

    const project = await Project.query().where('userId', other.id).firstOrFail()
    assert.equal(project.name, 'Shop')
    const architecture = await Architecture.query().where('projectId', project.id).firstOrFail()
    assert.equal(architecture.visibility, 'private')
    assert.isNull(architecture.shareToken)
    const diagram = await Diagram.query().where('architectureId', architecture.id).firstOrFail()
    assert.deepInclude(diagram.content, { kind: 'class' })
    assert.equal(diagram.version, 1)

    const milestone = await Milestone.query().where('architectureId', architecture.id).firstOrFail()
    assert.equal(milestone.userId, other.id)
    assert.equal(milestone.diagrams[0].diagramId, diagram.id)
    assert.isBelow(milestone.diagrams[1].diagramId, 0)

    const requirement = await Requirement.query().where('projectId', project.id).firstOrFail()
    const decisions = await withLinks(Decision.query().where('projectId', project.id)).orderBy('id')
    assert.lengthOf(decisions, 2)
    const [current, old] = decisions
    assert.deepEqual(
      current.requirements.map((row) => row.id),
      [requirement.id],
    )
    assert.deepEqual(
      current.diagrams.map((row) => row.id),
      [diagram.id],
    )
    assert.equal(current.parts[0].diagramId, diagram.id)
    assert.equal(old.supersededById, current.id)

    const config = await AgentConfig.query()
      .where('userId', other.id)
      .preload('rules')
      .preload('readyRules')
      .preload('roles')
      .firstOrFail()
    assert.equal(project.agentConfigId, config.id)
    assert.equal(config.notes, 'Mind the cart.')
    assert.equal(config.rules[0].text, 'Never log a card number.')
    assert.lengthOf(config.readyRules, GROUP && READY ? 1 : 0)
    assert.equal(config.roles[0].slug, 'reviewer')

    // Exporting what was imported gives the same file, ids and date apart.
    const again = await client.post('/exports').headers(json).loginAs(other).json({})
    const plain = (value: unknown) =>
      JSON.stringify(value, (key, field) =>
        /^(ref|.*Refs?|exportedAt|createdAt)$/.test(key) ? undefined : field,
      )
    assert.equal(plain(again.body()), plain(bundle))
  })

  test('a functional requirement goes through the file as it is', async ({ client, assert }) => {
    const { user, project } = await setup()
    await Requirement.create({
      projectId: project.id,
      userId: user.id,
      category: 'functional',
      priority: 'must',
      statement: 'A project keeps its five most recent code maps.',
      measure: null,
    })
    const bundle = (await client.post('/exports').headers(json).loginAs(user).json({})).body()
    assert.includeMembers(
      bundle.projects[0].requirements.map((item: { category: string }) => item.category),
      ['availability', 'functional'],
    )

    const other = await makeUser()
    ;(await upload(client, other, bundle)).assertStatus(201)
    const imported = await Project.query().where('userId', other.id).firstOrFail()
    const functional = await Requirement.query()
      .where('projectId', imported.id)
      .where('category', 'functional')
      .firstOrFail()
    assert.equal(functional.statement, 'A project keeps its five most recent code maps.')
  })

  test('a file written before the functional category still imports', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await updateFlag(FeatureFlagKey.DesignRecords, ON, user)
    // Written by hand as an export of that time: version 1, no key added since.
    const file = {
      format: 'coreloom-uml-export',
      version: 1,
      exportedAt: '2026-12-01T10:00:00.000Z',
      projects: [
        {
          name: 'Older',
          description: null,
          architectures: [],
          agentConfig: null,
          requirements: [
            {
              ref: 11,
              category: 'availability',
              priority: 'must',
              statement: 'Checkout stays up.',
              measure: '99.9% a month',
            },
            {
              ref: 12,
              category: 'constraint',
              priority: 'should',
              statement: 'Runs on one server.',
              measure: null,
            },
          ],
          decisions: [
            {
              ref: 21,
              title: 'Queue the mail',
              context: null,
              options: [{ name: 'Queue', pros: null, cons: null }],
              chosen: 'Queue',
              consequences: null,
              status: 'accepted',
              origin: 'owner',
              supersededByRef: null,
              supersedesRef: null,
              requirementRefs: [11],
              diagramRefs: [],
              parts: [],
            },
          ],
        },
      ],
      architectures: [],
      agentConfigs: [],
    }

    const imported = await upload(client, user, file)
    imported.assertStatus(201)
    const project = await Project.query().where('userId', user.id).firstOrFail()
    const requirements = await Requirement.query().where('projectId', project.id).orderBy('id')
    assert.deepEqual(
      requirements.map(({ category, priority, statement, measure }) => ({
        category,
        priority,
        statement,
        measure,
      })),
      file.projects[0].requirements.map(({ ref: _ref, ...fields }) => fields),
    )
    const [decision] = await withLinks(Decision.query().where('projectId', project.id))
    assert.deepEqual(
      decision.requirements.map((row) => row.id),
      [requirements[0].id],
    )
  })

  test('an import of 500 requirements is taken, 501 refused', async ({ client, assert }) => {
    const user = await makeUser()
    await updateFlag(FeatureFlagKey.DesignRecords, ON, user)
    const file = (count: number) => ({
      format: 'coreloom-uml-export',
      version: 1,
      exportedAt: '2026-12-23T10:00:00.000Z',
      projects: [
        {
          name: 'Large',
          description: null,
          architectures: [],
          agentConfig: null,
          requirements: Array.from({ length: count }, (_, index) => ({
            ref: index + 1,
            category: 'functional',
            priority: 'must',
            statement: `Rule ${index + 1}`,
            measure: null,
          })),
          decisions: [1, count].map((ref) => ({
            ref,
            title: `Serves rule ${ref}`,
            context: null,
            options: [{ name: 'Queue', pros: null, cons: null }],
            chosen: 'Queue',
            consequences: null,
            status: 'accepted',
            origin: 'owner',
            supersededByRef: null,
            supersedesRef: null,
            requirementRefs: [ref],
            diagramRefs: [],
            parts: [],
          })),
        },
      ],
      architectures: [],
      agentConfigs: [],
    })

    const refused = await upload(client, user, file(501))
    refused.assertStatus(422)
    assert.lengthOf(await Project.query().where('userId', user.id), 0)

    const imported = await upload(client, user, file(500))
    imported.assertStatus(201)
    const project = await Project.query().where('userId', user.id).firstOrFail()
    const requirements = await Requirement.query().where('projectId', project.id).orderBy('id')
    assert.lengthOf(requirements, 500)
    const statements = new Map(requirements.map((row) => [row.id, row.statement]))
    const decisions = await withLinks(Decision.query().where('projectId', project.id))
    assert.sameDeepMembers(
      decisions.map(({ title, requirements: served }) => [
        title,
        served.map((row) => statements.get(row.id)).join(),
      ]),
      [
        ['Serves rule 1', 'Rule 1'],
        ['Serves rule 500', 'Rule 500'],
      ],
    )
  })

  test('conventions shared by two projects travel once, and stay shared', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const { agentConfigId } = await Project.findOrFail(project.id)
    await Project.create({ userId: user.id, name: 'Blog', agentConfigId })
    const bundle = (await client.post('/exports').headers(json).loginAs(user).json({})).body()
    assert.lengthOf(bundle.agentConfigs, 1)
    assert.deepEqual(
      bundle.projects.map((item: { agentConfigRef: number }) => item.agentConfigRef),
      [bundle.agentConfigs[0].ref, bundle.agentConfigs[0].ref],
    )

    const other = await makeUser()
    const imported = await upload(client, other, bundle)
    imported.assertStatus(201)
    assert.equal(imported.body().imported.agentConfigs, 1)
    const config = await AgentConfig.findByOrFail('userId', other.id)
    const followers = await Project.query().where('userId', other.id)
    assert.deepEqual(
      followers.map((item) => item.agentConfigId),
      [config.id, config.id],
    )
  })

  test('a project exported alone brings the conventions it follows, not the others', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    await AgentConfig.create({ userId: user.id, name: 'Loose', targets: ['generic'], revision: 1 })
    const alone = await client
      .post('/exports')
      .headers(json)
      .loginAs(user)
      .json({ projectIds: [project.id], architectureIds: [], agentConfigIds: [] })
    assert.deepEqual(
      alone.body().agentConfigs.map((item: { name: string }) => item.name),
      ['Shop conventions'],
    )
  })

  test('a file from before conventions were shared still reads', async ({ client, assert }) => {
    const { user } = await setup()
    const bundle = (await client.post('/exports').headers(json).loginAs(user).json({})).body()
    const { ref: _ref, ...agentConfig } = bundle.agentConfigs[0]
    const { agentConfigRef: _link, ...project } = bundle.projects[0]
    const old = { ...bundle, projects: [{ ...project, agentConfig }], agentConfigs: [agentConfig] }

    const other = await makeUser()
    ;(await upload(client, other, old)).assertStatus(201)
    const imported = await Project.findByOrFail('userId', other.id)
    const configs = await AgentConfig.query().where('userId', other.id)
    assert.lengthOf(configs, 2)
    assert.isTrue(configs.some((item) => item.id === imported.agentConfigId))
  })

  test('refuses conventions the file does not hold, or holds twice', async ({ client, assert }) => {
    const { user } = await setup()
    const bundle = (await client.post('/exports').headers(json).loginAs(user).json({})).body()
    const [config] = bundle.agentConfigs
    const [project] = bundle.projects
    for (const change of [
      { agentConfigs: [] },
      { agentConfigs: [config, config] },
      { projects: [{ ...project, agentConfig: config }] },
    ]) {
      const other = await makeUser()
      ;(await upload(client, other, { ...bundle, ...change })).assertStatus(422)
      assert.lengthOf(await Project.query().where('userId', other.id), 0)
      assert.lengthOf(await AgentConfig.query().where('userId', other.id), 0)
    }
  })

  test('exports only what is named, and nothing of another account', async ({ client, assert }) => {
    const { user, architecture, alone } = await setup()
    const some = await client
      .post('/exports')
      .headers(json)
      .loginAs(user)
      .json({ projectIds: [], architectureIds: [architecture.id], agentConfigIds: [] })
    some.assertStatus(200)
    assert.lengthOf(some.body().projects, 0)
    assert.deepEqual(
      some.body().architectures.map((item: { title: string }) => item.title),
      ['Shop'],
    )
    assert.lengthOf(some.body().agentConfigs, 0)

    const stranger = await makeUser()
    const none = await client
      .post('/exports')
      .headers(json)
      .loginAs(stranger)
      .json({ architectureIds: [alone.id] })
    assert.lengthOf(none.body().architectures, 0)
    assert.lengthOf(none.body().projects, 0)
  })

  test('leaves out requirements, decisions and roles while their flags are off', async ({
    client,
    assert,
  }) => {
    const { user } = await setup()
    const bundle = (await client.post('/exports').headers(json).loginAs(user).json({})).body()

    const other = await makeUser()
    await updateFlag(FeatureFlagKey.DesignRecords, OFF, other)
    await updateFlag(FeatureFlagKey.AgentRoles, OFF, other)
    const imported = await upload(client, other, bundle)
    imported.assertStatus(201)
    assert.deepEqual(imported.body().imported.skipped, {
      skills: [],
      designRecords: 3,
      roles: 1,
      teams: 0,
      workflows: 0,
      workflowTemplates: 0,
      model: 0,
      codeLinks: 0,
    })
    const project = await Project.query().where('userId', other.id).firstOrFail()
    assert.lengthOf(await Decision.query().where('projectId', project.id), 0)
  })

  test('no built-in tool travels, the GitHub CLI like the other', async ({ client, assert }) => {
    const { user } = await setup()
    const config = await AgentConfig.findByOrFail('user_id', user.id)
    for (const tool of BUILTIN_TOOLS) {
      await config.related('tools').create(AgentConfigTool.columnsOf(tool))
    }

    const bundle = (await client.post('/exports').headers(json).loginAs(user).json({})).body()
    assert.notProperty(bundle.agentConfigs[0], 'tools')
    assert.notInclude(JSON.stringify(bundle), 'github-cli')
    const other = await makeUser()
    ;(await upload(client, other, bundle)).assertStatus(201)
    const copy = await AgentConfig.query().where('userId', other.id).preload('tools').firstOrFail()
    assert.lengthOf(copy.tools, 0)
  })

  test('workflows travel with their drawing, without the tools they name', async ({
    client,
    assert,
  }) => {
    const { user } = await setup()
    await updateFlag(FeatureFlagKey.AgentWorkflows, ON, user)
    const { workflow } = templateWorkflow(WORKFLOW_TEMPLATES[0], ['pnpm test'])
    const note = { id: 'note', position: { x: 3, y: 4 }, width: 50, height: 60, color: null }
    const drawn: Workflow = {
      ...workflow,
      graph: { ...workflow.graph, notes: [{ ...note, text: 'Ask Ana first.' }] },
    }
    const withTools: Workflow = {
      ...drawn,
      graph: {
        ...drawn.graph,
        nodes: drawn.graph.nodes.map((node) => {
          if (node.kind === 'start') return { ...node, tool: 'linear' }
          return node.kind === 'step' ? { ...node, tools: ['linear'] } : node
        }),
      },
    }
    const config = await AgentConfig.findByOrFail('user_id', user.id)
    await config.related('workflows').create(withTools)

    const bundle = (await client.post('/exports').headers(json).loginAs(user).json({})).body()
    const other = await makeUser()
    ;(await upload(client, other, bundle)).assertStatus(201)
    const copy = await AgentConfig.query()
      .where('userId', other.id)
      .preload('workflows')
      .firstOrFail()
    assert.deepEqual(
      copy.workflows.map((item) => item.toWorkflow()),
      [drawn],
    )

    await updateFlag(FeatureFlagKey.AgentWorkflows, OFF, user)
    const without = (await client.post('/exports').headers(json).loginAs(user).json({})).body()
    assert.notProperty(without.agentConfigs[0], 'workflows')
    const skipped = await upload(client, await makeUser(), bundle)
    skipped.assertStatus(201)
    assert.equal(skipped.body().imported.skipped.workflows, 1)
  })

  test('teams travel with the role of the main session', async ({ client, assert }) => {
    const { user } = await setup()
    await updateFlag(FeatureFlagKey.AgentTeams, ON, user)
    const config = await AgentConfig.findByOrFail('user_id', user.id)
    for (const slug of ['ceo', 'lead', 'dev', 'left']) {
      await config.related('roles').create({ ...ROLE, slug })
    }
    const team = { purpose: 'Builds.', mode: 'parallel' as const }
    await createTeam(config.id, user, { ...team, name: 'Dev', lead: 'lead', members: ['dev'] })
    const gone = { ...team, name: 'Alone', lead: 'left', members: ['reviewer'] }
    await createTeam(config.id, user, gone)
    // Without its lead, the second one is incomplete: it travels as it is.
    await config.related('roles').query().where('slug', 'left').delete()
    await setHead(config.id, user, 'ceo')

    const bundle = (await client.post('/exports').headers(json).loginAs(user).json({})).body()
    const file = bundle.agentConfigs[0]
    const other = await makeUser()
    ;(await upload(client, other, bundle)).assertStatus(201)
    const copy = await AgentConfig.query()
      .where('userId', other.id)
      .preload('headRole')
      .firstOrFail()
    assert.deepEqual(
      (await teamsOf(copy)).map((item) => item.team),
      [
        { ...team, slug: 'dev', name: 'Dev', lead: 'lead', members: ['dev'] },
        { ...team, slug: 'alone', name: 'Alone', lead: null, members: ['reviewer'] },
      ],
    )
    assert.equal(copy.headRole.slug, 'ceo')

    const [dev, alone] = file.teams
    for (const change of [
      { teams: [dev, { ...alone, members: ['dev'] }] },
      { teams: [dev, { ...alone, slug: 'dev' }] },
      { teams: [{ ...dev, members: ['ghost'] }] },
      { teams: [{ ...dev, name: 'Two\nlines' }] },
      { teams: [{ ...dev, purpose: `x ${MARKER_PREFIX}` }] },
      { head: 'dev' },
      { head: 'ghost' },
    ]) {
      const agentConfigs = [{ ...file, ...change }]
      const reader = await makeUser()
      ;(await upload(client, reader, { ...bundle, agentConfigs })).assertStatus(422)
      assert.lengthOf(await Project.query().where('userId', reader.id), 0)
    }

    await updateFlag(FeatureFlagKey.AgentTeams, OFF, user)
    const without = (await client.post('/exports').headers(json).loginAs(user).json({})).body()
    assert.notProperty(without.agentConfigs[0], 'teams')
    assert.notProperty(without.agentConfigs[0], 'head')
    const skipped = await upload(client, await makeUser(), bundle)
    skipped.assertStatus(201)
    assert.equal(skipped.body().imported.skipped.teams, 2)
  })

  test('refuses a file that does not hold together and keeps nothing of it', async ({
    client,
    assert,
  }) => {
    const { user } = await setup()
    const bundle = (await client.post('/exports').headers(json).loginAs(user).json({})).body()
    const other = await makeUser()

    bundle.projects[0].architectures[0].diagrams[0].content = { kind: 'class', classes: 'no' }
    const invalid = await upload(client, other, bundle)
    invalid.assertStatus(422)
    assert.include(invalid.body().error.message, 'Domain')
    assert.lengthOf(await Project.query().where('userId', other.id), 0)

    const notOurs = await upload(client, other, { format: 'something-else' })
    notOurs.assertStatus(422)

    const guest = await client.post('/imports').headers(json)
    guest.assertStatus(401)
  })
})
