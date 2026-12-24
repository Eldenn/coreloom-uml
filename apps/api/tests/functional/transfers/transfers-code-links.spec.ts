import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import type { UmlSpec } from '@coreloom-uml/uml'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import Architecture from '#app/architectures/models/architecture'
import DiagramCodeLink from '#app/code-maps/models/diagram-code-link'
import Diagram from '#app/diagrams/models/diagram'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import Milestone from '#app/milestones/models/milestone'
import { MODEL_CODE_LINK_LIMITS } from '#app/model/constants/model'
import ModelElement from '#app/model/models/model-element'
import ModelElementCodeLink from '#app/model/models/model-element-code-link'
import { setElementCodeLinks } from '#app/model/services/element-code-links'
import { createElement } from '#app/model/services/model-writes'
import Project from '#app/projects/models/project'
import { REQUIREMENT_LINK_LIMITS } from '#app/requirement-verdicts/constants/requirement-code-links'
import RequirementCodeLink from '#app/requirement-verdicts/models/requirement-code-link'
import Requirement from '#app/requirements/models/requirement'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { json, ON } from '#tests/helpers/model-views'

type Client = TestContext['client']

const OFF = { enabled: false, rollout: 0, rules: [] }
const FLAGS = [
  FeatureFlagKey.CodeMaps,
  FeatureFlagKey.ArchitectureAgents,
  FeatureFlagKey.ArchitectureModel,
  FeatureFlagKey.DesignRecords,
  FeatureFlagKey.RequirementVerdicts,
]
const ORDER: UmlSpec = {
  kind: 'class',
  classes: [{ id: 'Order' }, { id: 'Order_line' }],
  relations: [],
}
// Joined with `_`, the first two are the same text: they are two links all the same.
const VIEW_LINKS = [
  { elementId: 'Order', codeKey: 'line_item.ts', status: 'confirmed' },
  { elementId: 'Order_line', codeKey: 'item.ts', status: 'ignored' },
  { elementId: 'Order_line', codeKey: 'app/orders/', status: 'suggested' },
] as const
const API_PATTERNS = ['app:apps/api', 'apps/api/server.ts']

function makeUser() {
  return User.create({
    email: `transfers-links-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
}

/** An account with links of the three kinds: 3 on a view, 2 on a model, 3 on a requirement. */
async function setup() {
  const user = await makeUser()
  for (const flag of FLAGS) await updateFlag(flag, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  const architecture = await Architecture.create({
    userId: user.id,
    projectId: project.id,
    title: 'Shop',
    visibility: 'private',
  })
  const view = { title: 'Domain', kind: 'class', format: 'mermaid', content: ORDER } as const
  const diagram = await Diagram.create({
    ...view,
    architectureId: architecture.id,
    position: 0,
    version: 1,
  })
  await Diagram.create({
    ...view,
    title: 'Not linked',
    architectureId: architecture.id,
    position: 1,
    version: 1,
  })
  await Milestone.create({
    architectureId: architecture.id,
    userId: user.id,
    name: 'v1',
    diagrams: [{ ...view, diagramId: diagram.id, position: 0 }],
    diagramCount: 1,
  })
  await DiagramCodeLink.createMany(VIEW_LINKS.map((link) => ({ ...link, diagramId: diagram.id })))

  const api = await createElement(project, { key: 'api', kind: 'system', label: 'API' })
  const web = await createElement(project, { key: 'web', kind: 'system', label: 'Web' })
  if (!api.ok || !web.ok) throw new Error('element not created')
  await setElementCodeLinks(project, api.value.id, API_PATTERNS)

  const requirement = await Requirement.create({
    projectId: project.id,
    userId: user.id,
    category: 'functional',
    priority: 'must',
    statement: 'An order has a line.',
    measure: null,
  })
  const link = {
    projectId: project.id,
    userId: user.id,
    requirementId: requirement.id,
    proposedCommit: 'abc1234',
    providerKind: 'mistral',
    providerModel: 'secret-model',
  }
  await RequirementCodeLink.createMany([
    { ...link, codeKey: 'orders.ts#create', state: 'confirmed', origin: 'model' },
    { ...link, codeKey: 'orders.ts#remove', state: 'dismissed', origin: 'model' },
    { ...link, codeKey: 'orders.ts#proposed', state: 'proposed', origin: 'model' },
    { ...link, codeKey: 'orders.ts#list', state: 'confirmed', origin: 'owner' },
  ])
  return { user, project, architecture }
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

const plain = (value: unknown) =>
  JSON.stringify(value, (key, field) =>
    /^(ref|.*Refs?|exportedAt|createdAt)$/.test(key) ? undefined : field,
  )

test.group('Export and import - code links', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('the links of views, model elements and requirements go to another account', async ({
    client,
    assert,
  }) => {
    const { user } = await setup()
    const bundle = await exportOf(client, user)
    const [file] = bundle.projects
    const [view, other] = file.architectures[0].diagrams
    assert.sameDeepMembers(view.codeLinks, [...VIEW_LINKS])
    assert.notProperty(other, 'codeLinks')
    assert.notProperty(file.architectures[0].milestones[0].diagrams[0], 'codeLinks')
    const [api, web] = file.model.elements
    assert.deepEqual(api.codeLinks, API_PATTERNS)
    assert.notProperty(web, 'codeLinks')
    assert.deepEqual(file.requirements[0].codeLinks, [
      { codeKey: 'orders.ts#create', state: 'confirmed', origin: 'model' },
      { codeKey: 'orders.ts#remove', state: 'dismissed', origin: 'model' },
      { codeKey: 'orders.ts#list', state: 'confirmed', origin: 'owner' },
    ])
    for (const left of ['orders.ts#proposed', 'secret-model', 'abc1234'])
      assert.notInclude(JSON.stringify(bundle), left)

    const reader = await makeUser()
    const imported = await upload(client, reader, bundle)
    imported.assertStatus(201)
    assert.equal(imported.body().imported.skipped.codeLinks, 0)

    const project = await Project.findByOrFail('userId', reader.id)
    const architecture = await Architecture.findByOrFail('projectId', project.id)
    const diagram = await Diagram.query()
      .where('architectureId', architecture.id)
      .where('title', 'Domain')
      .firstOrFail()
    const viewLinks = await DiagramCodeLink.query().where('diagramId', diagram.id)
    assert.sameDeepMembers(
      viewLinks.map(({ elementId, codeKey, status }) => ({ elementId, codeKey, status })),
      [...VIEW_LINKS],
    )
    const element = await ModelElement.query()
      .where('projectId', project.id)
      .where('key', 'api')
      .firstOrFail()
    const modelLinks = await ModelElementCodeLink.query()
      .where('projectId', project.id)
      .orderBy('id')
    assert.deepEqual(
      modelLinks.map((link) => [
        link.modelElementId,
        link.userId,
        link.codeKeyPattern,
        link.match as string,
      ]),
      API_PATTERNS.map((pattern) => [element.id, reader.id, pattern, 'exact']),
    )
    const requirement = await Requirement.findByOrFail('projectId', project.id)
    const requirementLinks = await RequirementCodeLink.query()
      .where('projectId', project.id)
      .orderBy('id')
    assert.lengthOf(requirementLinks, 3)
    for (const link of requirementLinks) {
      assert.equal(link.requirementId, requirement.id)
      assert.equal(link.userId, reader.id)
      assert.isNull(link.orphanedAt)
      assert.isNull(link.proposedCommit)
      assert.isNull(link.providerModel)
    }

    // Exporting what was imported gives the same file, ids and dates apart.
    assert.equal(plain(await exportOf(client, reader)), plain(bundle))
  })

  test('an architecture exported by itself keeps the links of its views', async ({
    client,
    assert,
  }) => {
    const { user, architecture } = await setup()
    const bundle = await exportOf(client, user, {
      projectIds: [],
      architectureIds: [architecture.id],
      agentConfigIds: [],
    })
    assert.lengthOf(bundle.architectures[0].diagrams[0].codeLinks, 3)
    const reader = await makeUser()
    ;(await upload(client, reader, bundle)).assertStatus(201)
    const copy = await Architecture.query()
      .where('userId', reader.id)
      .preload('diagrams')
      .firstOrFail()
    const links = await DiagramCodeLink.query().whereIn(
      'diagramId',
      copy.diagrams.map((diagram) => diagram.id),
    )
    assert.lengthOf(links, 3)
  })

  test('each kind stays out, both ways, while its flag is off', async ({ client, assert }) => {
    const { user } = await setup()
    const bundle = await exportOf(client, user)
    // What each flag takes with it, among 3 links on a view, 2 on the model, 3 on a requirement.
    for (const [flag, skipped] of [
      [FeatureFlagKey.CodeMaps, 8],
      [FeatureFlagKey.ArchitectureAgents, 2],
      [FeatureFlagKey.ArchitectureModel, 2],
      [FeatureFlagKey.DesignRecords, 3],
      [FeatureFlagKey.RequirementVerdicts, 3],
    ] as const) {
      await updateFlag(flag, OFF, user)
      const without = JSON.stringify(await exportOf(client, user))
      assert.lengthOf(without.match(/"codeLinks"/g) ?? [], skipped === 8 ? 0 : 2, flag)
      const reader = await makeUser()
      const imported = await upload(client, reader, bundle)
      imported.assertStatus(201)
      assert.equal(imported.body().imported.skipped.codeLinks, skipped, flag)
      const project = await Project.findByOrFail('userId', reader.id)
      const stored = [
        await DiagramCodeLink.query().whereHas('diagram', (diagrams) =>
          diagrams.whereHas('architecture', (own) => own.where('userId', reader.id)),
        ),
        await ModelElementCodeLink.query().where('projectId', project.id),
        await RequirementCodeLink.query().where('projectId', project.id),
      ]
      assert.equal(stored.flat().length, 8 - skipped, flag)
      await updateFlag(flag, ON, user)
    }
  })

  test('refuses links that do not hold together, and keeps nothing', async ({ client, assert }) => {
    const { user } = await setup()
    const bundle = await exportOf(client, user)
    const reader = await makeUser()

    type File = {
      architectures: { diagrams: { codeLinks?: unknown[] }[] }[]
      model: { elements: { codeLinks?: string[] }[] }
      requirements: { codeLinks?: unknown[] }[]
    }
    const decided = (count: number, state: string) =>
      Array.from({ length: count }, (_, index) => ({
        codeKey: `${state}-${index}.ts`,
        state,
        origin: 'owner',
      }))
    const changes: [string, (file: File) => void][] = [
      [
        'a pattern on two elements',
        ({ model }) => {
          model.elements[1].codeLinks = [API_PATTERNS[0]]
        },
      ],
      [
        'a pattern twice on one element',
        ({ model }) => {
          model.elements[1].codeLinks = ['web.ts', 'web.ts']
        },
      ],
      [
        'not a pattern',
        ({ model }) => {
          model.elements[1].codeLinks = ['../outside']
        },
      ],
      [
        'too many patterns',
        ({ model }) => {
          model.elements[1].codeLinks = Array.from(
            { length: MODEL_CODE_LINK_LIMITS.perElement + 1 },
            (_, index) => `${index}.ts`,
          )
        },
      ],
      [
        'a view link twice',
        ({ architectures }) => {
          architectures[0].diagrams[1].codeLinks = [VIEW_LINKS[0], VIEW_LINKS[0]]
        },
      ],
      [
        'too many confirmed',
        ({ requirements }) => {
          requirements[0].codeLinks = decided(
            REQUIREMENT_LINK_LIMITS.perRequirement + 1,
            'confirmed',
          )
        },
      ],
      [
        'too many stored',
        ({ requirements }) => {
          requirements[0].codeLinks = decided(
            REQUIREMENT_LINK_LIMITS.storedPerRequirement + 1,
            'dismissed',
          )
        },
      ],
      [
        'a requirement link twice',
        ({ requirements }) => {
          requirements[0].codeLinks = [...decided(1, 'dismissed'), ...decided(1, 'dismissed')]
        },
      ],
      [
        'a proposed link',
        ({ requirements }) => {
          requirements[0].codeLinks = decided(1, 'proposed')
        },
      ],
    ]
    for (const [name, change] of changes) {
      const broken = structuredClone(bundle)
      change(broken.projects[0])
      const refused = await upload(client, reader, broken)
      assert.equal(refused.status(), 422, name)
      assert.lengthOf(await Project.query().where('userId', reader.id), 0, name)
    }

    // At the limits, it is taken.
    const full = structuredClone(bundle)
    full.projects[0].requirements[0].codeLinks = [
      ...decided(REQUIREMENT_LINK_LIMITS.perRequirement, 'confirmed'),
      ...decided(
        REQUIREMENT_LINK_LIMITS.storedPerRequirement - REQUIREMENT_LINK_LIMITS.perRequirement,
        'dismissed',
      ),
    ]
    ;(await upload(client, reader, full)).assertStatus(201)
  })
})
