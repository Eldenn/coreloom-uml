import ace from '@adonisjs/core/services/ace'
import db from '@adonisjs/lucid/services/db'
import { test } from '@japa/runner'
import Architecture from '#app/architectures/models/architecture'
import { ModelCodeLinkMatch } from '#app/model/constants/model'
import ModelElementCodeLink from '#app/model/models/model-element-code-link'
import { createElement } from '#app/model/services/model-writes'
import Project from '#app/projects/models/project'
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
} from '#tests/helpers/model-views'
import ModelReindex from '../../../commands/model-reindex.js'

type Client = Parameters<typeof owner>[0]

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
  { boundaries: [{ id: 'shop', label: 'Shop', kind: 'system' }] },
)

const CHECKOUT = {
  kind: 'sequence' as const,
  participants: [{ id: 'customer' }, { id: 'api' }],
  steps: [{ type: 'message' as const, from: 'customer', to: 'api', arrow: 'sync', text: 'Pay' }],
}

/**
 * A linked architecture A drawing the shop as a C4 view, a linked B drawing a checkout sequence
 * between the customer and `api`, and C, unlinked, drawing its own `api`.
 */
async function setup(client: Client, email: string) {
  const { user, project } = await owner(client, email)
  const a = await architecture(client, user, project.id)
  const b = await architecture(client, user, project.id)
  const c = await architecture(client, user, project.id)
  await Architecture.query().where('id', c.id).update({ modelLinkedAt: null })
  const shopView = (await addView(client, user, a.id, SHOP_VIEW)).diagram
  const checkout = (await addView(client, user, b.id, CHECKOUT as never)).diagram
  const unlinked = (await addView(client, user, c.id, c4([{ id: 'api', label: 'Other' }]))).diagram
  const ids = {
    api: (await elementOf(project.id, 'api')).id,
    db: (await elementOf(project.id, 'db')).id,
    shop: (await elementOf(project.id, 'shop')).id,
    customer: (await elementOf(project.id, 'customer')).id,
  }
  const sheet = (elementId: number, as: User = user, projectId = project.id) =>
    client.get(`/projects/${projectId}/model/elements/${elementId}`).headers(json).loginAs(as)
  const impact = (elementId: number) =>
    client
      .get(`/projects/${project.id}/model/elements/${elementId}/impact`)
      .headers(json)
      .loginAs(user)
  return { user, project, a, b, c, shopView, checkout, unlinked, ids, sheet, impact }
}

const appearanceIds = (body: { appearances: { diagramId: number }[] }) =>
  body.appearances.map((appearance) => appearance.diagramId).sort((x, y) => x - y)

test.group('Model element sheet', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('answers the element, its relations, parent, children and appearances', async ({
    client,
    assert,
  }) => {
    const { a, b, shopView, checkout, ids, sheet } = await setup(client, 'sheet@example.com')

    const response = await sheet(ids.api)

    response.assertStatus(200)
    const body = response.body()
    assert.equal(body.element.key, 'api')
    assert.deepEqual(body.parent, { id: ids.shop, key: 'shop', label: 'Shop', kind: 'system' })
    assert.deepEqual(body.children, [])
    assert.deepEqual(
      body.outgoing.map((r: { label: string; other: { key: string } }) => [r.label, r.other.key]),
      [['Reads', 'db']],
    )
    assert.deepEqual(
      body.incoming.map((r: { label: string; other: { key: string } }) => [r.label, r.other.key]),
      [['Uses', 'customer']],
    )
    assert.sameDeepMembers(body.appearances, [
      {
        architectureId: a.id,
        architectureTitle: 'Shop',
        diagramId: shopView.id,
        title: 'View',
        kind: 'c4',
        level: 'container',
        asBoundary: false,
      },
      {
        architectureId: b.id,
        architectureTitle: 'Shop',
        diagramId: checkout.id,
        title: 'View',
        kind: 'sequence',
        level: null,
        asBoundary: false,
      },
    ])
    assert.equal(body.appearanceCount, 2)
    assert.notProperty(body, 'decisions')
    assert.notProperty(body, 'modelRevision')

    const shop = (await sheet(ids.shop)).body()
    assert.deepEqual(
      shop.children.map((child: { key: string }) => child.key),
      ['api', 'db'],
    )
    assert.isNull(shop.parent)
    assert.deepEqual(appearanceIds(shop), [shopView.id])
    // The shop view draws the shop as its boundary (its inside), the API as a box in it.
    assert.isTrue(shop.appearances[0].asBoundary)
  })

  test('follows the saves of the views and an architecture leaving the project', async ({
    client,
    assert,
  }) => {
    const { user, a, b, shopView, checkout, ids, sheet } = await setup(
      client,
      'sheet-saves@example.com',
    )

    // The box goes from the view: the element stays in the model, the view no longer lists it.
    const saved = await saveView(client, user, a.id, shopView.id, {
      content: c4(
        [
          { id: 'api', label: 'API', boundary: 'shop' },
          { id: 'customer', kind: 'person', label: 'Customer' },
        ],
        [{ from: 'customer', to: 'api', label: 'Uses' }],
        { boundaries: [{ id: 'shop', label: 'Shop', kind: 'system' }] },
      ),
      version: shopView.version,
    })
    saved.assertStatus(200)
    const dbSheet = (await sheet(ids.db)).body()
    assert.deepEqual(dbSheet.appearances, [])
    assert.equal(dbSheet.appearanceCount, 0)

    const moved = await client
      .patch(`/architectures/${b.id}`)
      .headers(json)
      .loginAs(user)
      .json({ projectId: null })
    moved.assertStatus(200)
    assert.deepEqual(appearanceIds((await sheet(ids.api)).body()), [shopView.id])
    assert.notInclude(appearanceIds((await sheet(ids.customer)).body()), checkout.id)
  })

  test('indexes a duplicated linked architecture and a restored milestone', async ({
    client,
    assert,
  }) => {
    const { user, a, shopView, ids, sheet } = await setup(client, 'sheet-copies@example.com')

    const kept = await client
      .post(`/architectures/${a.id}/milestones`)
      .headers(json)
      .loginAs(user)
      .json({ name: 'Before' })
    kept.assertStatus(201)
    const copy = await client.post(`/architectures/${a.id}/duplicate`).headers(json).loginAs(user)
    copy.assertStatus(201)
    const copyView = copy
      .body()
      .architecture.diagrams.find((diagram: { title: string }) => diagram.title === 'View')
    assert.include(appearanceIds((await sheet(ids.db)).body()), copyView.id)

    await saveView(client, user, a.id, shopView.id, {
      content: c4([{ id: 'api', label: 'API' }]),
      version: shopView.version,
    })
    assert.notInclude(appearanceIds((await sheet(ids.db)).body()), shopView.id)
    const restored = await client
      .post(`/architectures/${a.id}/milestones/${kept.body().milestone.id}/restore`)
      .headers(json)
      .loginAs(user)
    restored.assertStatus(200)
    assert.include(appearanceIds((await sheet(ids.db)).body()), shopView.id)
  })

  test('is 404 with the flag off, for another account and for another project', async ({
    client,
  }) => {
    const { user, project, ids, sheet } = await setup(client, 'sheet-owner@example.com')
    const { user: stranger, project: theirs } = await owner(client, 'sheet-stranger@example.com')
    const { user: unflagged } = await owner(client, 'sheet-unflagged@example.com', { model: false })
    const mine = await Project.create({ userId: user.id, name: 'Other', description: null })
    const elsewhere = await createElement(mine, { key: 'erp', kind: 'system', label: 'ERP' })
    if (!elsewhere.ok) throw new Error('element not created')

    ;(await sheet(ids.api, stranger)).assertStatus(404)
    ;(await sheet(ids.api, stranger, theirs.id)).assertStatus(404)
    ;(await sheet(elsewhere.value.id)).assertStatus(404)
    ;(await sheet(ids.api, unflagged)).assertStatus(404)
    for (const as of [stranger, unflagged]) {
      ;(
        await client
          .get(`/projects/${project.id}/model/elements/${ids.api}/impact`)
          .headers(json)
          .loginAs(as)
      ).assertStatus(404)
    }
  })

  test('model:reindex rebuilds the appearances from the stored views', async ({
    client,
    assert,
  }) => {
    const { project, shopView, checkout, ids, sheet } = await setup(
      client,
      'sheet-reindex@example.com',
    )
    await db.from('model_view_elements').whereIn('diagram_id', [shopView.id, checkout.id]).delete()
    assert.deepEqual((await sheet(ids.api)).body().appearances, [])

    ace.ui.switchMode('raw')
    const command = await ace.create(ModelReindex, [`--project=${project.id}`])
    await command.exec()
    ace.ui.switchMode('normal')

    command.assertSucceeded()
    assert.deepEqual(appearanceIds((await sheet(ids.api)).body()), [shopView.id, checkout.id])
  })
})

test.group('Model element impact', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('lists the views, relations, children and code links a deletion takes', async ({
    client,
    assert,
  }) => {
    const { project, a, b, shopView, checkout, ids, impact } = await setup(
      client,
      'impact@example.com',
    )
    await ModelElementCodeLink.create({
      modelElementId: ids.shop,
      projectId: project.id,
      userId: project.userId,
      codeKeyPattern: 'app:apps/api',
      match: ModelCodeLinkMatch.Exact,
    })

    const api = await impact(ids.api)

    api.assertStatus(200)
    const view = (
      diagram: { id: number; version: number },
      architectureId: number,
      kind: string,
    ) => ({
      architectureId,
      architectureTitle: 'Shop',
      diagramId: diagram.id,
      title: 'View',
      kind,
      version: diagram.version,
    })
    assert.deepEqual(api.body().element, {
      id: ids.api,
      key: 'api',
      label: 'API',
      kind: 'container',
    })
    // The checkout's steps name `api`: the deletion would be refused there.
    assert.sameDeepMembers(api.body().deletion.views, [
      { ...view(shopView, a.id, 'c4'), removable: true },
      { ...view(checkout, b.id, 'sequence'), removable: false },
    ])
    assert.sameMembers(
      api.body().deletion.relations.map((relation: { label: string }) => relation.label),
      ['Uses', 'Reads'],
    )
    assert.deepEqual(api.body().deletion.children, [])
    assert.deepEqual(api.body().deletion.codeLinks, [])
    assert.sameDeepMembers(api.body().keyChange.views, [
      view(shopView, a.id, 'c4'),
      view(checkout, b.id, 'sequence'),
    ])

    const shop = (await impact(ids.shop)).body()
    assert.deepEqual(
      shop.deletion.children.map((child: { key: string }) => child.key),
      ['api', 'db'],
    )
    assert.deepEqual(
      shop.deletion.codeLinks.map((link: { codeKeyPattern: string }) => link.codeKeyPattern),
      ['app:apps/api'],
    )
    assert.deepEqual(
      shop.deletion.views.map((entry: { diagramId: number }) => entry.diagramId),
      [shopView.id],
    )
  })
})

test.group('Project counts - model elements', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('counts the model elements of each project', async ({ client, assert }) => {
    const { user, project } = await setup(client, 'counts@example.com')
    const bare = await Project.create({ userId: user.id, name: 'Bare', description: null })

    const list = await client.get('/projects').headers(json).loginAs(user)
    list.assertStatus(200)
    const counts = Object.fromEntries(
      list
        .body()
        .data.map((item: { id: number; modelElementCount: number }) => [
          item.id,
          item.modelElementCount,
        ]),
    )
    assert.deepEqual(counts, { [project.id]: 4, [bare.id]: 0 })
    const shown = await client.get(`/projects/${project.id}`).headers(json).loginAs(user)
    assert.equal(shown.body().project.modelElementCount, 4)
  })
})
