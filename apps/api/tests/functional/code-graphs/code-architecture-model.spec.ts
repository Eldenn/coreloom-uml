import { readFileSync } from 'node:fs'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import type { C4Diagram } from '@coreloom-uml/uml'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { ArchitectureOrigin } from '#app/architectures/constants/origin'
import Architecture from '#app/architectures/models/architecture'
import type { ArchitectureDetailOutput } from '#app/architectures/validators/architectures-output'
import Diagram from '#app/diagrams/models/diagram'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import type { AdoptionOutput } from '#app/model/validators/model-adoption-output'
import Project from '#app/projects/models/project'
import type User from '#app/users/models/user'
import { tryPropose } from '#tests/helpers/architecture-proposals'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { json, ON, owner } from '#tests/helpers/model-views'

type Client = TestContext['client']

/** The version 2 map of this repository (see `packages/codemap/fixtures/README.md`). */
const COMMITTED_MAP = readFileSync(
  app.makePath('../../packages/codemap/fixtures/coreloom-uml-map.json.gz'),
)

/** An owner with `architecture-model`, `code-maps` and `code-graph` on, and a project. */
async function setup(client: Client, email: string) {
  const context = await owner(client, email)
  await updateFlag(FeatureFlagKey.CodeMaps, ON, context.user)
  await updateFlag(FeatureFlagKey.CodeGraph, ON, context.user)
  await updateFlag(FeatureFlagKey.ArchitectureAgents, ON, context.user)
  return context
}

async function upload(client: Client, user: User, projectId: number) {
  const response = await client
    .post(`/projects/${projectId}/code-maps`)
    .headers(json)
    .loginAs(user)
    .file('file', COMMITTED_MAP, { filename: 'map.json.gz' })
  response.assertStatus(201)
}

async function generated(projectId: number): Promise<Architecture> {
  return Architecture.query()
    .where('projectId', projectId)
    .where('generatedFrom', ArchitectureOrigin.Code)
    .firstOrFail()
}

async function containersView(architecture: Architecture): Promise<Diagram> {
  return Diagram.query()
    .where('architectureId', architecture.id)
    .where('title', 'Containers')
    .firstOrFail()
}

async function detail(client: Client, user: User, id: number) {
  const response = await client.get(`/architectures/${id}`).headers(json).loginAs(user)
  response.assertStatus(200)
  return (response.body() as { architecture: ArchitectureDetailOutput }).architecture
}

const modelRows = async (projectId: number) => ({
  elements: Number(
    (await db.from('model_elements').where('project_id', projectId).count('* as n'))[0].n,
  ),
  relations: Number(
    (await db.from('model_relations').where('project_id', projectId).count('* as n'))[0].n,
  ),
})

test.group('Code graph - the generated Code architecture and the architecture model', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })

  test('is created unlinked, and stays unlinked with the model untouched at the next map', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup(client, 'code-model-unlinked@example.com')
    await upload(client, user, project.id)
    const code = await generated(project.id)
    assert.isFalse((await detail(client, user, code.id)).modelLinked)
    const before = await modelRows(project.id)

    await upload(client, user, project.id)

    assert.equal((await generated(project.id)).id, code.id)
    assert.isFalse((await detail(client, user, code.id)).modelLinked)
    assert.deepEqual(await modelRows(project.id), before)
  })

  test('is never offered for adoption, nor adopted, nor linked', async ({ client, assert }) => {
    const { user, project } = await setup(client, 'code-model-adoption@example.com')
    await upload(client, user, project.id)
    const code = await generated(project.id)
    const view = await containersView(code)
    const drawn = (view.content as C4Diagram).elements[0]?.id as string
    const before = await modelRows(project.id)

    const analysis = await client
      .get(`/projects/${project.id}/model/adoption`)
      .headers(json)
      .loginAs(user)
    analysis.assertStatus(200)
    const body = analysis.body() as AdoptionOutput
    assert.notInclude(
      body.architectures.map((architecture) => architecture.id),
      code.id,
    )

    const items = (item: Record<string, unknown>) =>
      client
        .post(`/projects/${project.id}/model/adoption/items`)
        .headers(json)
        .loginAs(user)
        .json(item)
    ;(
      await items({ action: 'rename', key: drawn, diagramId: view.id, to: 'renamed' })
    ).assertStatus(404)
    ;(await items({ action: 'create', key: drawn, diagramId: view.id })).assertStatus(404)

    const link = await client
      .post(`/architectures/${code.id}/model-link`)
      .headers(json)
      .loginAs(user)
    link.assertStatus(422)
    assert.equal(link.body().error.code, 'generated')

    assert.isNull((await Architecture.findOrFail(code.id)).modelLinkedAt)
    assert.deepEqual(await modelRows(project.id), before)
    assert.deepEqual((await Diagram.findOrFail(view.id)).content, view.content)
  })

  test('its duplicate is an ordinary architecture: not generated, not linked', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup(client, 'code-model-duplicate@example.com')
    await upload(client, user, project.id)
    const code = await generated(project.id)

    const copy = await client
      .post(`/architectures/${code.id}/duplicate`)
      .headers(json)
      .loginAs(user)
    copy.assertStatus(201)
    const created = (copy.body() as { architecture: ArchitectureDetailOutput }).architecture
    assert.isNull(created.generatedFrom)
    assert.isFalse(created.modelLinked)
    // The copy is the owner's: the adoption offers it like any unlinked architecture.
    const analysis = (
      await client.get(`/projects/${project.id}/model/adoption`).headers(json).loginAs(user)
    ).body() as AdoptionOutput
    assert.include(
      analysis.architectures.map((architecture) => architecture.id),
      created.id,
    )
  })

  test('a move takes it out of what the code generates; the next map makes a new one', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup(client, 'code-model-move@example.com')
    const other = await Project.create({ userId: user.id, name: 'Other', description: null })
    await upload(client, user, project.id)
    await upload(client, user, other.id)
    const code = await generated(project.id)

    // Into a project that has its own generated architecture.
    const moved = await client
      .patch(`/architectures/${code.id}`)
      .headers(json)
      .loginAs(user)
      .json({ projectId: other.id })
    moved.assertStatus(200)
    assert.isNull((await Architecture.findOrFail(code.id)).generatedFrom)
    assert.equal((await generated(other.id)).projectId, other.id)
    assert.notEqual((await generated(other.id)).id, code.id)

    // Out of any project.
    const second = await generated(other.id)
    ;(
      await client
        .patch(`/architectures/${second.id}`)
        .headers(json)
        .loginAs(user)
        .json({ projectId: null })
    ).assertStatus(200)
    assert.isNull((await Architecture.findOrFail(second.id)).generatedFrom)

    await upload(client, user, project.id)
    assert.notEqual((await generated(project.id)).id, code.id)
  })

  test('a proposal naming one of its views is refused as view_not_linked', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup(client, 'code-model-proposal@example.com')
    await upload(client, user, project.id)
    const view = await containersView(await generated(project.id))
    const drawn = (view.content as C4Diagram).elements[0]?.id as string

    const result = await tryPropose(project, [
      { op: 'remove_from_view', viewId: view.id, key: drawn },
    ])

    assert.isFalse(result.ok)
    if (result.ok || result.reason !== 'invalid') throw new Error('expected a refusal')
    // Beside it, the model's own `element_missing`: nothing of the generated views is in the model.
    assert.include(
      result.problems.map((problem) => problem.code),
      'view_not_linked',
    )
    assert.notInclude(
      result.problems.map((problem) => problem.code),
      'view_missing',
    )
  })
})
