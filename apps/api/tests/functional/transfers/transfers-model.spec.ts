import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { type ArchitectureModel, modelDelta } from '@coreloom-uml/uml'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import Architecture from '#app/architectures/models/architecture'
import Diagram from '#app/diagrams/models/diagram'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import Milestone from '#app/milestones/models/milestone'
import ModelElement from '#app/model/models/model-element'
import ModelRelation from '#app/model/models/model-relation'
import { createElement, createRelation, updateElement } from '#app/model/services/model-writes'
import { MODEL_VIEW_ELEMENTS } from '#app/model/services/view-index'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import {
  addView,
  architecture,
  c4,
  elementOf,
  json,
  labelIn,
  owner,
  renameInModel,
} from '#tests/helpers/model-views'

type Client = TestContext['client']

const OFF = { enabled: false, rollout: 0, rules: [] }

const write = async <T>(result: Promise<{ ok: true; value: T } | { ok: false }>) => {
  const outcome = await result
  if (!outcome.ok) throw new Error('model write refused')
  return outcome.value
}

function upload(client: Client, user: User, bundle: unknown) {
  return client
    .post('/imports')
    .headers(json)
    .loginAs(user)
    .file('file', Buffer.from(JSON.stringify(bundle)), { filename: 'export.json' })
}

/**
 * A project whose model holds `shop` (a system with an owner and a tag), `api` and `db` (from a
 * linked view, `api` in `shop`), `api` → `db` and an unlabelled `api` → `shop`; plus an
 * architecture of the same project that is not linked.
 */
async function seed(client: Client, email: string) {
  const { user, project } = await owner(client, email)
  const linked = await architecture(client, user, project.id)
  await addView(
    client,
    user,
    linked.id,
    c4(
      [
        { id: 'api', label: 'API', technology: 'AdonisJS' },
        { id: 'db', label: 'Database' },
      ],
      [{ from: 'api', to: 'db', label: 'Reads' }],
    ),
  )
  const shop = await write(
    createElement(project, {
      key: 'shop',
      kind: 'system',
      label: 'Shop',
      owner: 'Team A',
      tags: ['core'],
      links: [{ label: 'Repository', url: 'https://example.com/shop' }],
    }),
  )
  const api = await elementOf(project.id, 'api')
  await write(updateElement(project, api.id, { parentId: shop.id }))
  await write(createRelation(project, { fromId: api.id, toId: shop.id, label: '' }))
  // The stored copy of the view says API, the model Backend: the file carries the model's.
  await renameInModel(project, 'api', 'Backend')
  const loose = await Architecture.create({
    userId: user.id,
    projectId: project.id,
    title: 'Not linked',
    visibility: 'private',
  })
  await Diagram.create({
    architectureId: loose.id,
    title: 'Sketch',
    kind: 'class',
    format: 'mermaid',
    content: null,
    position: 0,
    version: 1,
  })
  return { user, project }
}

/** The model of a project as comparable rows: elements by key, relations by keys. */
async function modelRows(projectId: number) {
  const elements = await ModelElement.query().where('projectId', projectId).orderBy('key')
  const keyOf = new Map(elements.map((element) => [element.id, element.key]))
  const relations = await ModelRelation.query().where('projectId', projectId)
  return {
    elements: elements.map((element) => ({
      key: element.key,
      kind: element.kind,
      parent: element.parentId === null ? null : keyOf.get(element.parentId),
      label: element.label,
      technology: element.technology,
      owner: element.owner,
      tags: element.tags,
      links: element.links,
      status: element.status,
    })),
    relations: relations
      .map((relation) => [keyOf.get(relation.fromId), keyOf.get(relation.toId), relation.label])
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  }
}

test.group('Export and import - architecture model', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('a project exported with its model is imported with the same elements, relations and links', async ({
    client,
    assert,
  }) => {
    const { user, project } = await seed(client, 'transfers-model@example.com')
    const exported = await client.post('/exports').headers(json).loginAs(user).json({})
    exported.assertStatus(200)
    const bundle = exported.body()
    assert.equal(bundle.version, 1)
    const [file] = bundle.projects
    assert.lengthOf(file.model.elements, 3)
    assert.lengthOf(file.model.relations, 2)
    const [linked, loose] = file.architectures
    assert.isTrue(linked.modelLinked)
    assert.notProperty(loose, 'modelLinked')
    // The view as it reads: the model's name, not the stored copy's.
    const view = linked.diagrams.find(
      (diagram: { content: unknown }) => diagram.content !== null && diagram.content !== undefined,
    )
    assert.equal(labelIn(view.content, 'api'), 'Backend')

    const other = await User.create({
      email: 'transfers-model-other@example.com',
      password: 'a-very-strong-passphrase',
    })
    const imported = await upload(client, other, bundle)
    imported.assertStatus(201)
    assert.equal(imported.body().imported.skipped.model, 0)

    const copy = await Project.query().where('userId', other.id).firstOrFail()
    assert.deepEqual(await modelRows(copy.id), await modelRows(project.id))
    const architectures = await Architecture.query().where('projectId', copy.id).orderBy('id')
    assert.deepEqual(
      architectures.map((item) => [item.title, item.modelLinkedAt !== null]),
      [
        ['Shop', true],
        ['Not linked', false],
      ],
    )
    // The linked views are indexed against the new model: the sheet lists them.
    const api = await elementOf(copy.id, 'api')
    const indexed = await db.from(MODEL_VIEW_ELEMENTS).where('element_id', api.id)
    assert.lengthOf(indexed, 1)
    const elements = await ModelElement.query().where('projectId', copy.id)
    assert.isTrue(elements.every((element) => element.userId === other.id))

    // Exporting what was imported gives the same model, ids apart.
    const again = await client.post('/exports').headers(json).loginAs(other).json({})
    const plain = (value: unknown) =>
      JSON.stringify(value, (key, field) => (/^(ref|.*Refs?)$/.test(key) ? undefined : field))
    assert.equal(plain(again.body().projects[0].model), plain(file.model))
  })

  test('leaves the model out, both ways, while the flag is off, and counts it', async ({
    client,
    assert,
  }) => {
    const { user } = await seed(client, 'transfers-model-off@example.com')
    const bundle = (await client.post('/exports').headers(json).loginAs(user).json({})).body()

    const other = await User.create({
      email: 'transfers-model-off-other@example.com',
      password: 'a-very-strong-passphrase',
    })
    await updateFlag(FeatureFlagKey.ArchitectureModel, OFF, other)
    const imported = await upload(client, other, bundle)
    imported.assertStatus(201)
    assert.equal(imported.body().imported.skipped.model, 5)
    const copy = await Project.query().where('userId', other.id).firstOrFail()
    assert.lengthOf(await ModelElement.query().where('projectId', copy.id), 0)
    const architectures = await Architecture.query().where('projectId', copy.id)
    assert.isTrue(architectures.every((item) => item.modelLinkedAt === null))

    const off = (await client.post('/exports').headers(json).loginAs(user).json({})).body()
    assert.notProperty(off.projects[0], 'model')
    assert.notProperty(off.projects[0].architectures[0], 'modelLinked')
  })

  test('refuses a file whose model does not hold together, and keeps nothing', async ({
    client,
    assert,
  }) => {
    const { user } = await seed(client, 'transfers-model-refused@example.com')
    const bundle = (await client.post('/exports').headers(json).loginAs(user).json({})).body()
    const other = await User.create({
      email: 'transfers-model-refused-other@example.com',
      password: 'a-very-strong-passphrase',
    })

    const duplicated = structuredClone(bundle)
    duplicated.projects[0].model.elements[1].key = duplicated.projects[0].model.elements[0].key
    const dangling = structuredClone(bundle)
    dangling.projects[0].model.relations[0].toRef = 999_999
    // Two elements under one ref: their parent and relations could follow either.
    const twice = structuredClone(bundle)
    twice.projects[0].model.elements[1].ref = twice.projects[0].model.elements[0].ref

    for (const file of [duplicated, dangling, twice]) {
      const refused = await upload(client, other, file)
      refused.assertStatus(422)
      assert.include(refused.body().error.message, 'Shop: ')
    }
    const refusedTwice = await upload(client, other, twice)
    assert.include(refusedTwice.body().error.message, 'two elements of its architecture model are')
    // Refused even when the model would be left out.
    await updateFlag(FeatureFlagKey.ArchitectureModel, OFF, other)
    ;(await upload(client, other, twice)).assertStatus(422)
    assert.lengthOf(await Project.query().where('userId', other.id), 0)
  })

  test('a milestone keeps its model through an export and an import', async ({
    client,
    assert,
  }) => {
    const { user, project } = await seed(client, 'transfers-model-milestone@example.com')
    const linked = await Architecture.query()
      .where('projectId', project.id)
      .whereNotNull('modelLinkedAt')
      .firstOrFail()
    const kept = await client
      .post(`/architectures/${linked.id}/milestones`)
      .headers(json)
      .loginAs(user)
      .json({ name: 'v1' })
    kept.assertStatus(201)
    const original = await Milestone.findOrFail(kept.body().milestone.id)

    const bundle = (await client.post('/exports').headers(json).loginAs(user).json({})).body()
    const [milestone] = bundle.projects[0].architectures[0].milestones
    assert.lengthOf(milestone.model.elements, 3)
    assert.lengthOf(milestone.model.relations, 2)

    const other = await User.create({
      email: 'transfers-model-milestone-other@example.com',
      password: 'a-very-strong-passphrase',
    })
    ;(await upload(client, other, bundle)).assertStatus(201)
    const copy = await Architecture.query()
      .where('userId', other.id)
      .whereNotNull('modelLinkedAt')
      .firstOrFail()
    const imported = await Milestone.query().where('architectureId', copy.id).firstOrFail()
    // The same model (an empty text and `external: false` read as their absence).
    const delta = modelDelta(
      original.model as ArchitectureModel,
      imported.model as ArchitectureModel,
    )
    assert.isTrue(Object.values(delta).every((items) => items.length === 0))
    assert.lengthOf(imported.model?.elements ?? [], 3)

    // Its comparison still reads: nothing changed since in the imported project.
    const shown = await client
      .get(`/architectures/${copy.id}/milestones/${imported.id}`)
      .headers(json)
      .loginAs(other)
    assert.deepEqual(shown.body().milestone.modelDelta.changedElements, [])
    assert.deepEqual(shown.body().milestone.modelDelta.removedElements, [])

    // Left out, and counted, while the flag is off for the importer.
    const third = await User.create({
      email: 'transfers-model-milestone-third@example.com',
      password: 'a-very-strong-passphrase',
    })
    await updateFlag(FeatureFlagKey.ArchitectureModel, OFF, third)
    const skipped = await upload(client, third, bundle)
    assert.equal(skipped.body().imported.skipped.model, 10)
    // The account holds two architectures: only the one that came linked has the milestone.
    const none = await Milestone.query()
      .whereIn('architectureId', Architecture.query().where('userId', third.id).select('id'))
      .firstOrFail()
    assert.isNull(none.model)
  })
})
