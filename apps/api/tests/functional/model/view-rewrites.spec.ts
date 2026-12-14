import type { C4Diagram, SequenceDiagram, UmlSpec } from '@coreloom-uml/uml'
import { test } from '@japa/runner'
import Architecture from '#app/architectures/models/architecture'
import ModelElement from '#app/model/models/model-element'
import ModelRelation from '#app/model/models/model-relation'
import type User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import {
  addView,
  architecture,
  c4,
  elementOf,
  json,
  owner,
  saveView,
  storedView,
} from '#tests/helpers/model-views'

type Client = Parameters<typeof owner>[0]

const BOUNDARIES = { boundaries: [{ id: 'shop', label: 'Shop', kind: 'system' }] }

/** A, linked: the shop with its API and database inside, and the customer. */
const SHOP_VIEW = c4(
  [
    { id: 'api', label: 'API', boundary: 'shop' },
    { id: 'db', label: 'DB', shape: 'database', boundary: 'shop' },
    { id: 'customer', kind: 'person', label: 'Customer' },
  ],
  [
    { from: 'customer', to: 'api', label: 'Uses' },
    { from: 'api', to: 'db', label: 'Reads' },
  ],
  { ...BOUNDARIES, layout: { api: { x: 1, y: 2 }, db: { x: 3, y: 4 } } },
)

/** D, linked: the API and the database again, with a second relation between them. */
const DATA_VIEW = c4(
  [
    { id: 'api', label: 'API' },
    { id: 'db', label: 'DB', shape: 'database' },
  ],
  [
    { from: 'api', to: 'db', label: 'Reads' },
    { from: 'api', to: 'db', label: 'Writes' },
  ],
)

/** B, linked: a checkout between the customer and the API, the database not drawn. */
const CHECKOUT: SequenceDiagram = {
  kind: 'sequence',
  participants: [{ id: 'customer' }, { id: 'api' }],
  steps: [{ type: 'message', from: 'customer', to: 'api', arrow: 'sync', text: 'Pay' }],
}

async function setup(client: Client, email: string) {
  const { user, project } = await owner(client, email)
  const a = await architecture(client, user, project.id)
  const b = await architecture(client, user, project.id)
  const c = await architecture(client, user, project.id)
  const d = await architecture(client, user, project.id)
  await Architecture.query().where('id', c.id).update({ modelLinkedAt: null })
  const shopView = (await addView(client, user, a.id, SHOP_VIEW)).diagram
  const checkout = (await addView(client, user, b.id, CHECKOUT)).diagram
  // Unlinked: its `db` is another thing, never rewritten.
  const unlinked = (await addView(client, user, c.id, c4([{ id: 'db', label: 'Other DB' }])))
    .diagram
  const dataView = (await addView(client, user, d.id, DATA_VIEW)).diagram
  const base = `/projects/${project.id}/model`
  const remove = (path: string, as: User = user) =>
    client.delete(`${base}/${path}`).headers(json).loginAs(as)
  const relationOf = async (fromKey: string, toKey: string, label: string) => {
    const from = await elementOf(project.id, fromKey)
    const to = await elementOf(project.id, toKey)
    return ModelRelation.query()
      .where('fromId', from.id)
      .where('toId', to.id)
      .where('label', label)
      .firstOrFail()
  }
  return {
    user,
    project,
    a,
    b,
    c,
    d,
    shopView,
    checkout,
    unlinked,
    dataView,
    base,
    remove,
    relationOf,
  }
}

const c4Of = async (id: number) => (await storedView(id)).content as C4Diagram
const versionOf = async (id: number) => (await storedView(id)).version
const relationsOf = (view: C4Diagram) => view.relations.map((r) => [r.from, r.to, r.label ?? ''])

/**
 * `setup`, plus a linked view of D that draws the linked container `api` reading `db` drawn as a
 * system: the model's `db` is a container, so that `Reads` is not the model's relation `reads`.
 */
async function withOtherKind(client: Client, email: string) {
  const context = await setup(client, email)
  const other = (
    await addView(
      client,
      context.user,
      context.d.id,
      c4(
        [
          { id: 'api', label: 'API' },
          { id: 'db', kind: 'system', label: 'Billing' },
        ],
        [{ from: 'api', to: 'db', label: 'Reads' }],
      ),
    )
  ).diagram
  return { ...context, other, reads: await context.relationOf('api', 'db', 'Reads') }
}

test.group('Model deletion rewrites views', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('removes an element from the views that draw it, and only those', async ({
    client,
    assert,
  }) => {
    const { project, shopView, checkout, unlinked, dataView, remove } = await setup(
      client,
      'delete-element@example.com',
    )
    const db = await elementOf(project.id, 'db')
    const untouched = { checkout: checkout.version, unlinked: await versionOf(unlinked.id) }

    const response = await remove(`elements/${db.id}`)

    response.assertStatus(200)
    assert.sameDeepMembers(response.body().views, [
      { id: shopView.id, version: shopView.version + 1 },
      { id: dataView.id, version: dataView.version + 1 },
    ])
    const shop = await c4Of(shopView.id)
    assert.deepEqual(
      shop.elements.map((e) => e.id),
      ['api', 'customer'],
    )
    assert.deepEqual(relationsOf(shop), [['customer', 'api', 'Uses']])
    assert.deepEqual(shop.layout, { api: { x: 1, y: 2 } })
    assert.deepEqual(relationsOf(await c4Of(dataView.id)), [])
    assert.equal(await versionOf(checkout.id), untouched.checkout)
    assert.equal(await versionOf(unlinked.id), untouched.unlinked)
    assert.equal(((await storedView(unlinked.id)).content as C4Diagram).elements[0]?.id, 'db')
    assert.isNull(await ModelElement.find(db.id))
    assert.lengthOf(await ModelRelation.query().where('toId', db.id), 0)
  })

  test('a tab opened before the deletion gets 409 and cannot bring the element back', async ({
    client,
    assert,
  }) => {
    const { user, project, a, shopView, remove } = await setup(client, 'delete-stale@example.com')
    const db = await elementOf(project.id, 'db')
    ;(await remove(`elements/${db.id}`)).assertStatus(200)

    const stale = await saveView(client, user, a.id, shopView.id, {
      content: SHOP_VIEW,
      version: shopView.version,
    })

    stale.assertStatus(409)
    assert.equal(stale.body().diagram.version, shopView.version + 1)
    assert.notInclude(
      (await ModelElement.query().where('projectId', project.id)).map((element) => element.key),
      'db',
    )
  })

  test("moves a removed boundary's children out, and their parent goes", async ({
    client,
    assert,
  }) => {
    const { project, shopView, remove } = await setup(client, 'delete-boundary@example.com')
    const shop = await elementOf(project.id, 'shop')

    ;(await remove(`elements/${shop.id}`)).assertStatus(200)

    const view = await c4Of(shopView.id)
    assert.deepEqual(view.boundaries, [])
    assert.isTrue(view.elements.every((e) => e.boundary === undefined))
    assert.isNull((await elementOf(project.id, 'api')).parentId)
  })

  test('refuses while a step of a sequence names the element, writing nothing', async ({
    client,
    assert,
  }) => {
    const { project, shopView, checkout, remove } = await setup(client, 'delete-step@example.com')
    const customer = await elementOf(project.id, 'customer')

    const response = await remove(`elements/${customer.id}`)

    response.assertStatus(409)
    assert.equal(response.body().error.diagramId, checkout.id)
    assert.isNotNull(await ModelElement.find(customer.id))
    assert.equal(await versionOf(shopView.id), shopView.version)
  })

  test('removes a sequence participant no step names', async ({ client, assert }) => {
    const { user, project, b, checkout, remove } = await setup(client, 'delete-idle@example.com')
    const saved = await saveView(client, user, b.id, checkout.id, {
      content: { ...CHECKOUT, participants: [...CHECKOUT.participants, { id: 'db' }] },
      version: checkout.version,
    })
    saved.assertStatus(200)
    const db = await elementOf(project.id, 'db')

    const response = await remove(`elements/${db.id}`)

    response.assertStatus(200)
    assert.deepInclude(response.body().views, { id: checkout.id, version: checkout.version + 2 })
    const sequence = (await storedView(checkout.id)).content as SequenceDiagram
    assert.deepEqual(
      sequence.participants.map((p) => p.id),
      ['customer', 'api'],
    )
  })

  test('leaves a box of another kind with that id, and the impact does not list it', async ({
    client,
    assert,
  }) => {
    const { user, project, d, dataView, remove } = await setup(client, 'delete-kind@example.com')
    // A linked view draws `db` as a system: not the model's container `db`, so not linked.
    const other = (
      await addView(client, user, d.id, c4([{ id: 'db', kind: 'system', label: 'Billing' }]))
    ).diagram
    const db = await elementOf(project.id, 'db')

    const impact = await client
      .get(`/projects/${project.id}/model/elements/${db.id}/impact`)
      .headers(json)
      .loginAs(user)
    impact.assertStatus(200)
    const listed = impact.body().deletion.views.map((view: { diagramId: number }) => view.diagramId)
    assert.include(listed, dataView.id)
    assert.notInclude(listed, other.id)

    const response = await remove(`elements/${db.id}`)

    response.assertStatus(200)
    assert.notInclude(
      response.body().views.map((view: { id: number }) => view.id),
      other.id,
    )
    const kept = await c4Of(other.id)
    assert.deepEqual(
      kept.elements.map((e) => [e.id, e.kind]),
      [['db', 'system']],
    )
    assert.equal(await versionOf(other.id), other.version)
  })

  test('rolls the rewritten views back when the model refuses the deletion last', async ({
    client,
    assert,
  }) => {
    const { project, shopView, dataView, remove } = await setup(client, 'delete-late@example.com')
    const db = await elementOf(project.id, 'db')
    const customer = await elementOf(project.id, 'customer')
    const before = await c4Of(shopView.id)
    // Written around the checks: a container under a person breaks the model, so `deleteElement`
    // refuses the deletion after the views were rewritten in the same transaction.
    await ModelElement.create({
      projectId: project.id,
      userId: project.userId,
      key: 'broken',
      kind: 'container',
      parentId: customer.id,
      label: 'Broken',
      status: 'current',
      external: false,
      tags: [],
      links: [],
    })

    const response = await remove(`elements/${db.id}`)

    response.assertStatus(422)
    assert.include(
      response.body().error.problems.map((problem: { code: string }) => problem.code),
      'parent_kind',
    )
    assert.equal(await versionOf(shopView.id), shopView.version)
    assert.equal(await versionOf(dataView.id), dataView.version)
    assert.deepEqual(await c4Of(shopView.id), before)
    assert.isNotNull(await ModelElement.find(db.id))
  })

  test('is 404 for another account, writing nothing', async ({ client, assert }) => {
    const { project, shopView, remove } = await setup(client, 'delete-owner@example.com')
    const { user: stranger } = await owner(client, 'delete-stranger@example.com')
    const db = await elementOf(project.id, 'db')
    const relation = await ModelRelation.query().where('toId', db.id).firstOrFail()

    ;(await remove(`elements/${db.id}`, stranger)).assertStatus(404)
    ;(await remove(`relations/${relation.id}`, stranger)).assertStatus(404)
    assert.equal(await versionOf(shopView.id), shopView.version)
  })
})

test.group('Model relation writes rewrite views', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('deleting a relation removes it from both views; their next save keeps it out', async ({
    client,
    assert,
  }) => {
    const { user, a, shopView, checkout, dataView, base, remove, relationOf } = await setup(
      client,
      'relation-delete@example.com',
    )
    const reads = await relationOf('api', 'db', 'Reads')
    const impact = await client
      .get(`${base}/relations/${reads.id}/impact`)
      .headers(json)
      .loginAs(user)
    impact.assertStatus(200)
    assert.sameMembers(
      impact.body().views.map((view: { diagramId: number }) => view.diagramId),
      [shopView.id, dataView.id],
    )

    const response = await remove(`relations/${reads.id}`)

    response.assertStatus(200)
    assert.sameDeepMembers(response.body().views, [
      { id: shopView.id, version: shopView.version + 1 },
      { id: dataView.id, version: dataView.version + 1 },
    ])
    assert.deepEqual(relationsOf(await c4Of(shopView.id)), [['customer', 'api', 'Uses']])
    // Another relation between the same elements is left alone.
    assert.deepEqual(relationsOf(await c4Of(dataView.id)), [['api', 'db', 'Writes']])
    assert.equal(await versionOf(checkout.id), checkout.version)

    const stale = await saveView(client, user, a.id, shopView.id, {
      content: SHOP_VIEW,
      version: shopView.version,
    })
    stale.assertStatus(409)
    const fresh = await storedView(shopView.id)
    const saved = await saveView(client, user, a.id, shopView.id, {
      content: fresh.content as UmlSpec,
      version: fresh.version,
    })
    saved.assertStatus(200)
    assert.isNull(await ModelRelation.find(reads.id))
    assert.lengthOf(
      await ModelRelation.query().where('label', 'Reads').where('fromId', reads.fromId),
      0,
    )
  })

  test('a new label relabels the relation in the views; their next save adds no second one', async ({
    client,
    assert,
  }) => {
    const { user, project, a, shopView, dataView, base, relationOf } = await setup(
      client,
      'relation-relabel@example.com',
    )
    const reads = await relationOf('api', 'db', 'Reads')
    const patch = (body: Record<string, unknown>) =>
      client.patch(`${base}/relations/${reads.id}`).headers(json).loginAs(user).json(body)

    const response = await patch({ label: 'Queries' })

    response.assertStatus(200)
    assert.equal(response.body().relation.label, 'Queries')
    assert.sameDeepMembers(response.body().views, [
      { id: shopView.id, version: shopView.version + 1 },
      { id: dataView.id, version: dataView.version + 1 },
    ])
    assert.deepEqual(relationsOf(await c4Of(shopView.id)), [
      ['customer', 'api', 'Uses'],
      ['api', 'db', 'Queries'],
    ])
    assert.deepEqual(relationsOf(await c4Of(dataView.id)), [
      ['api', 'db', 'Queries'],
      ['api', 'db', 'Writes'],
    ])

    const fresh = await storedView(shopView.id)
    ;(
      await saveView(client, user, a.id, shopView.id, {
        content: fresh.content as UmlSpec,
        version: fresh.version,
      })
    ).assertStatus(200)
    const db = await elementOf(project.id, 'db')
    assert.sameMembers(
      (await ModelRelation.query().where('toId', db.id)).map((relation) => relation.label),
      ['Queries', 'Writes'],
    )

    // A new technology rewrites no view.
    const technology = await patch({ technology: 'SQL' })
    technology.assertStatus(200)
    assert.deepEqual(technology.body().views, [])
    assert.equal(await versionOf(shopView.id), fresh.version + 1)
  })

  test('deleting a relation leaves one drawn to a box of another kind, and the impact does not list it', async ({
    client,
    assert,
  }) => {
    const { user, shopView, dataView, base, remove, other, reads } = await withOtherKind(
      client,
      'relation-kind-delete@example.com',
    )

    const impact = await client
      .get(`${base}/relations/${reads.id}/impact`)
      .headers(json)
      .loginAs(user)
    impact.assertStatus(200)
    assert.sameMembers(
      impact.body().views.map((view: { diagramId: number }) => view.diagramId),
      [shopView.id, dataView.id],
    )

    const removed = await remove(`relations/${reads.id}`)

    removed.assertStatus(200)
    assert.sameDeepMembers(removed.body().views, [
      { id: shopView.id, version: shopView.version + 1 },
      { id: dataView.id, version: dataView.version + 1 },
    ])
    assert.deepEqual(relationsOf(await c4Of(other.id)), [['api', 'db', 'Reads']])
    assert.equal(await versionOf(other.id), other.version)
  })

  test('relabelling a relation leaves one drawn to a box of another kind', async ({
    client,
    assert,
  }) => {
    const { user, shopView, dataView, base, other, reads } = await withOtherKind(
      client,
      'relation-kind-relabel@example.com',
    )

    const relabelled = await client
      .patch(`${base}/relations/${reads.id}`)
      .headers(json)
      .loginAs(user)
      .json({ label: 'Queries' })

    relabelled.assertStatus(200)
    assert.sameDeepMembers(relabelled.body().views, [
      { id: shopView.id, version: shopView.version + 1 },
      { id: dataView.id, version: dataView.version + 1 },
    ])
    assert.deepEqual(relationsOf(await c4Of(other.id)), [['api', 'db', 'Reads']])
    assert.equal(await versionOf(other.id), other.version)
  })

  test('a label already taken by another relation is refused, writing nothing', async ({
    client,
    assert,
  }) => {
    const { user, shopView, base, relationOf } = await setup(client, 'relation-taken@example.com')
    const reads = await relationOf('api', 'db', 'Reads')

    const response = await client
      .patch(`${base}/relations/${reads.id}`)
      .headers(json)
      .loginAs(user)
      .json({ label: 'Writes' })

    response.assertStatus(422)
    assert.equal(await versionOf(shopView.id), shopView.version)
    assert.equal((await ModelRelation.findOrFail(reads.id)).label, 'Reads')
  })
})
