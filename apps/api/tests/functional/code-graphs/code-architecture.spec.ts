import { readFileSync } from 'node:fs'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import {
  ARCHITECTURE_GRAPH_VERSION,
  type ArchitectureGraph,
  type GraphNode,
} from '@coreloom-uml/codemap'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import {
  type C4Diagram,
  formatDiagramText,
  parseDiagramText,
  type UmlSpec,
} from '@coreloom-uml/uml'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { ArchitectureOrigin } from '#app/architectures/constants/origin'
import Architecture from '#app/architectures/models/architecture'
import type { ArchitectureDetailOutput } from '#app/architectures/validators/architectures-output'
import { syncCodeArchitecture } from '#app/code-graphs/services/code-architecture'
import { CODE_ARCHITECTURE_LIMITS } from '#app/code-graphs/services/code-architecture-views'
import CodeMap from '#app/code-maps/models/code-map'
import Diagram from '#app/diagrams/models/diagram'
import { checkDiagramValue } from '#app/diagrams/services/diagram-content'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }

/** The version 2 map of this repository (see `packages/codemap/fixtures/README.md`). */
const COMMITTED_MAP = readFileSync(
  app.makePath('../../packages/codemap/fixtures/coreloom-uml-map.json.gz'),
)

async function setup({ graph = true }: { graph?: boolean } = {}) {
  const user = await User.create({
    email: `code-architecture-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  await updateFlag(FeatureFlagKey.CodeMaps, ON, user)
  if (graph) await updateFlag(FeatureFlagKey.CodeGraph, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Coreloom', description: null })
  return { user, project }
}

async function upload(client: Client, user: User, projectId: number) {
  const response = await client
    .post(`/projects/${projectId}/code-maps`)
    .headers(json)
    .loginAs(user)
    .file('file', COMMITTED_MAP, { filename: 'map.json.gz' })
  response.assertStatus(201)
}

function generated(projectId: number) {
  return Architecture.query()
    .where('projectId', projectId)
    .where('generatedFrom', ArchitectureOrigin.Code)
    .first()
}

function viewsOf(architecture: Architecture) {
  return Diagram.query().where('architectureId', architecture.id).orderBy('position', 'asc')
}

test.group('Code graph - the generated Code architecture', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })

  test('is created from the map, with views that all pass checkDiagramValue', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    await upload(client, user, project.id)

    const architecture = await generated(project.id)
    assert.isNotNull(architecture)
    const views = await viewsOf(architecture as Architecture)
    const titles = views.map((view) => view.title)
    assert.includeMembers(titles, [
      'System context',
      'Containers',
      'Components: @coreloom-uml/api',
      'Components: @coreloom-uml/web',
    ])
    for (const view of views) {
      assert.equal(view.kind, 'c4')
      const checked = checkDiagramValue(view.content)
      assert.isNotNull(checked.diagram, view.title)
      const content = checked.diagram as { elements: unknown[] }
      assert.isAtMost(content.elements.length, CODE_ARCHITECTURE_LIMITS.elementsPerView)
    }
    const containers = views.find((view) => view.title === 'Containers')?.content as {
      elements: { label: string }[]
    }
    assert.includeMembers(
      containers.elements.map((element) => element.label),
      ['@coreloom-uml/api', 'Postgres', 'Redis', 'Object storage', 'E2B'],
    )

    const detail = await client
      .get(`/architectures/${(architecture as Architecture).id}`)
      .headers(json)
      .loginAs(user)
    detail.assertStatus(200)
    assert.equal(
      (detail.body() as { architecture: ArchitectureDetailOutput }).architecture.generatedFrom,
      'code',
    )
  })

  test('is updated in place by the next map, and puts back what was deleted', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    await upload(client, user, project.id)
    const architecture = (await generated(project.id)) as Architecture
    const before = await viewsOf(architecture)
    const context = before.find((view) => view.title === 'System context') as Diagram
    const containers = before.find((view) => view.title === 'Containers') as Diagram
    await containers.delete()

    await upload(client, user, project.id)

    const after = await viewsOf(architecture)
    const contextAfter = after.find((view) => view.title === 'System context')
    assert.equal(contextAfter?.id, context.id)
    assert.equal(contextAfter?.version, context.version + 1)
    assert.isDefined(after.find((view) => view.title === 'Containers'))
    assert.lengthOf(after, before.length)
    assert.lengthOf(
      await Architecture.query()
        .where('projectId', project.id)
        .where('generatedFrom', ArchitectureOrigin.Code),
      1,
    )

    // Deleted by its owner, the generated architecture comes back with the next map.
    await architecture.delete()
    await upload(client, user, project.id)
    assert.isNotNull(await generated(project.id))
  })

  test('is not generated while code-graph is off', async ({ client, assert }) => {
    const { user, project } = await setup({ graph: false })
    await upload(client, user, project.id)

    assert.isNull(await generated(project.id))
  })

  test('keeps the layout and the direction the owner gave a view', async ({ client, assert }) => {
    const { user, project } = await setup()
    await upload(client, user, project.id)
    const architecture = (await generated(project.id)) as Architecture
    const containers = (await viewsOf(architecture)).find(
      (view) => view.title === 'Containers',
    ) as Diagram
    const content = containers.content as C4Diagram
    const [first] = content.elements
    containers.merge({
      content: {
        ...content,
        direction: 'LR',
        layout: { [first?.id as string]: { x: 120, y: 340 }, gone: { x: 1, y: 2 } },
      },
    })
    await containers.save()

    await upload(client, user, project.id)

    const after = (await Diagram.findOrFail(containers.id)).content as {
      direction?: string
      layout?: Record<string, { x: number; y: number }>
    }
    assert.equal(after.direction, 'LR')
    assert.deepEqual(after.layout, { [first?.id as string]: { x: 120, y: 340 } })
  })

  test('is left out of the conformance and the reviews against the code', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    await upload(client, user, project.id)
    const architecture = (await generated(project.id)) as Architecture
    const ids = (await viewsOf(architecture)).map((view) => view.id)

    const conformance = await client
      .get(`/projects/${project.id}/code-maps/conformance`)
      .headers(json)
      .loginAs(user)
    conformance.assertStatus(200)
    const listed = (conformance.body() as { diagrams: { diagramId: number }[] }).diagrams
    assert.isTrue(listed.every((entry) => !ids.includes(entry.diagramId)))

    const codeMap = await CodeMap.query().where('projectId', project.id).firstOrFail()
    const review = await client
      .post('/code-reviews')
      .headers(json)
      .loginAs(user)
      .json({ codeMapId: codeMap.id, diagramIds: [ids[0]] })
    review.assertStatus(422)
  })

  test('drops the component view of an application gone, and keeps titles unique', async ({
    assert,
  }) => {
    const { project } = await setup()
    const codeMap = new CodeMap()
    codeMap.merge({ id: 0, projectId: project.id })
    const app = (key: string, name: string, path: string): GraphNode => ({
      key,
      name,
      path,
      kind: 'application',
    })
    const graph = (nodes: GraphNode[]): ArchitectureGraph => ({
      version: ARCHITECTURE_GRAPH_VERSION,

      nodes,
      edges: [],
      processes: [],
    })

    await syncCodeArchitecture(
      codeMap,
      graph([
        app('app:apps/a', 'web', 'apps/a'),
        app('app:apps/b', 'web', 'apps/b'),
        app('app:apps/old', 'old', 'apps/old'),
      ]),
    )
    const architecture = (await generated(project.id)) as Architecture
    const titles = async () => (await viewsOf(architecture)).map((view) => view.title).sort()
    assert.deepEqual(await titles(), [
      'Components: old',
      'Components: web (apps/a)',
      'Components: web (apps/b)',
      'Containers',
      'System context',
    ])

    await syncCodeArchitecture(codeMap, graph([app('app:apps/a', 'web', 'apps/a')]))
    assert.deepEqual(await titles(), ['Components: web', 'Containers', 'System context'])
  })

  test('keeps a hostile folder name a label in Mermaid and PlantUML, adding no directive', async ({
    assert,
  }) => {
    const { project } = await setup()
    const codeMap = new CodeMap()
    codeMap.merge({ id: 0, projectId: project.id })
    const hostile = 'x", "y") !include %getenv("APP_KEY")'
    await syncCodeArchitecture(codeMap, {
      version: ARCHITECTURE_GRAPH_VERSION,

      nodes: [
        { key: 'app:apps/api', name: 'api', path: 'apps/api', kind: 'application' },
        {
          key: `apps/api/${hostile}/`,
          name: hostile,
          path: `apps/api/${hostile}`,
          kind: 'module',
          parent: 'app:apps/api',
        },
      ],
      edges: [],
      processes: [],
    })
    const architecture = (await generated(project.id)) as Architecture
    const view = (await viewsOf(architecture)).find(
      (item) => item.title === 'Components: api',
    ) as Diagram
    for (const format of ['mermaid', 'plantuml'] as const) {
      const text = formatDiagramText(view.content as UmlSpec, format)
      // No line of the text is a directive but the C4 library PlantUML needs.
      const directives = text
        .split('\n')
        .filter((line) => /^\s*!/.test(line) && !line.includes('<C4/'))
      assert.deepEqual(directives, [], format)
      const back = parseDiagramText(text, format)
      assert.deepEqual(back.problems, [], format)
      const labels = (back.diagram as { elements: { label: string }[] }).elements.map(
        (element) => element.label,
      )
      assert.include(labels, hostile, format)
    }
  })
})
