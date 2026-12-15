import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import Architecture from '#app/architectures/models/architecture'
import DecisionPart from '#app/decisions/models/decision-part'
import { agentContextDesign, projectDesign } from '#app/decisions/services/project-design'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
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
  ON,
  owner,
  renameInModel,
} from '#tests/helpers/model-views'

type Client = Parameters<typeof owner>[0]

/** Two containers drawn as `Worker`: a line that names two elements. */
const VIEW = c4(
  [
    { id: 'api', label: 'API', boundary: 'shop' },
    { id: 'db', label: 'Database', boundary: 'shop' },
    { id: 'mailer', label: 'Worker' },
    { id: 'billing', label: 'Worker' },
  ],
  [{ from: 'api', to: 'db', label: 'Reads' }],
  { boundaries: [{ id: 'shop', label: 'Shop', kind: 'system' }] },
)

/** An owner with the model and the design records on, a linked architecture drawing `VIEW`. */
async function setup(client: Client, email: string) {
  const { user, project, secret } = await owner(client, email)
  await updateFlag(FeatureFlagKey.DesignRecords, ON, user)
  const linked = await architecture(client, user, project.id)
  const view = (await addView(client, user, linked.id, VIEW)).diagram
  const ids = {
    api: (await elementOf(project.id, 'api')).id,
    db: (await elementOf(project.id, 'db')).id,
  }
  return { user, project, secret, linked, view, ids }
}

function create(client: Client, user: User, projectId: number, extra: Record<string, unknown>) {
  return client
    .post(`/projects/${projectId}/decisions`)
    .headers(json)
    .loginAs(user)
    .json({ title: 'Where are orders kept?', options: [{ name: 'Postgres' }], ...extra })
}

const patch = (client: Client, user: User, id: number, body: Record<string, unknown>) =>
  client.patch(`/decisions/${id}`).headers(json).loginAs(user).json(body)

const keys = (body: { decision: { elements: { key: string }[] } }) =>
  body.decision.elements.map((element) => element.key)

test.group('Decisions - elements of the architecture model', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('names elements of its project, replaced whole, and lists them by key', async ({
    client,
    assert,
  }) => {
    const { user, project, ids } = await setup(client, 'elements-crud@example.com')

    const created = await create(client, user, project.id, { elements: [ids.db, ids.api] })

    created.assertStatus(201)
    assert.deepEqual(created.body().decision.elements, [
      { id: ids.api, key: 'api', label: 'API', kind: 'container' },
      { id: ids.db, key: 'db', label: 'Database', kind: 'container' },
    ])
    const id = created.body().decision.id
    const untouched = await patch(client, user, id, { title: 'Where are orders stored?' })
    assert.deepEqual(keys(untouched.body()), ['api', 'db'])
    const replaced = await patch(client, user, id, { elements: [ids.db] })
    replaced.assertStatus(200)
    assert.deepEqual(keys(replaced.body()), ['db'])
    const listed = await client.get(`/projects/${project.id}/decisions`).headers(json).loginAs(user)
    assert.deepEqual(
      listed.body().data[0].elements.map((element: { key: string }) => element.key),
      ['db'],
    )
  })

  test('loses the link when the element is deleted', async ({ client, assert }) => {
    const { user, project, ids } = await setup(client, 'elements-delete@example.com')
    const created = await create(client, user, project.id, { elements: [ids.api, ids.db] })

    const deleted = await client
      .delete(`/projects/${project.id}/model/elements/${ids.db}`)
      .headers(json)
      .loginAs(user)

    deleted.assertStatus(200)
    const listed = await client.get(`/projects/${project.id}/decisions`).headers(json).loginAs(user)
    const decision = listed
      .body()
      .data.find((item: { id: number }) => item.id === created.body().decision.id)
    assert.deepEqual(
      decision.elements.map((element: { key: string }) => element.key),
      ['api'],
    )
  })

  test("refuses an element of another project, and any while the model's flag is off", async ({
    client,
    assert,
  }) => {
    const { user, project, ids } = await setup(client, 'elements-refused@example.com')
    const other = await Project.create({ userId: user.id, name: 'Other', description: null })
    const elsewhere = await createElement(other, { key: 'erp', kind: 'system', label: 'ERP' })
    if (!elsewhere.ok) throw new Error('element not created')

    const foreign = await create(client, user, project.id, {
      elements: [ids.api, elsewhere.value.id],
    })
    foreign.assertStatus(422)
    assert.equal(foreign.body().error.field, 'elements')
    const kept = await create(client, user, project.id, { elements: [ids.api] })
    const patched = await patch(client, user, kept.body().decision.id, {
      elements: [elsewhere.value.id],
    })
    patched.assertStatus(422)
    assert.equal(patched.body().error.field, 'elements')

    await updateFlag(FeatureFlagKey.ArchitectureModel, { ...ON, enabled: false }, user)
    const off = await create(client, user, project.id, { elements: [ids.api] })
    off.assertStatus(422)
    assert.equal(off.body().error.field, 'elements')
    // The ones it names already may be sent back, or fewer, as the Design tab's form does.
    const resent = await patch(client, user, kept.body().decision.id, {
      title: 'Kept while off',
      elements: [ids.api],
    })
    resent.assertStatus(200)
    const added = await patch(client, user, kept.body().decision.id, {
      elements: [ids.api, ids.db],
    })
    added.assertStatus(422)
    // What was named stays named, and listed.
    const listed = await client.get(`/projects/${project.id}/decisions`).headers(json).loginAs(user)
    const decision = listed
      .body()
      .data.find((item: { id: number }) => item.id === kept.body().decision.id)
    assert.deepEqual(
      decision.elements.map((element: { key: string }) => element.key),
      ['api'],
    )
  })

  test('stores a part naming one linked element as that element; keeps the others', async ({
    client,
    assert,
  }) => {
    const { user, project, view, ids } = await setup(client, 'elements-parts@example.com')
    await renameInModel(project, 'api', 'Orders API')
    const part = (type: string, label: string) => ({ diagramId: view.id, type, label })

    const created = await create(client, user, project.id, {
      parts: [
        part('element', 'Orders API'),
        part('element', 'Shop'),
        part('relation', 'Orders API → Database: Reads'),
        part('element', 'Worker'),
        // The stored line, which the served view no longer shows.
        part('element', 'API'),
      ],
    })

    created.assertStatus(201)
    assert.deepEqual(keys(created.body()), ['api', 'shop'])
    assert.deepEqual(created.body().decision.parts, [
      part('relation', 'Orders API → Database: Reads'),
      part('element', 'Worker'),
      part('element', 'API'),
    ])
    // Sent again with an element already named: it is not named twice, and the set is kept.
    const again = await patch(client, user, created.body().decision.id, {
      parts: [part('element', 'Database')],
    })
    assert.deepEqual(keys(again.body()), ['api', 'db', 'shop'])
    assert.deepEqual(again.body().decision.parts, [])
    assert.include(
      again.body().decision.elements.map((element: { id: number }) => element.id),
      ids.db,
    )
  })

  test('keeps a part of an unlinked view, and every part while the flag is off', async ({
    client,
    assert,
  }) => {
    const { user, project, view } = await setup(client, 'elements-unlinked@example.com')
    const unlinked = await architecture(client, user, project.id)
    await Architecture.query().where('id', unlinked.id).update({ modelLinkedAt: null })
    const other = (await addView(client, user, unlinked.id, c4([{ id: 'api', label: 'API' }])))
      .diagram

    const kept = await create(client, user, project.id, {
      parts: [{ diagramId: other.id, type: 'element', label: 'API' }],
    })
    assert.deepEqual(keys(kept.body()), [])

    await updateFlag(FeatureFlagKey.ArchitectureModel, { ...ON, enabled: false }, user)
    const off = await create(client, user, project.id, {
      parts: [{ diagramId: view.id, type: 'element', label: 'API' }],
    })
    off.assertStatus(201)
    assert.deepEqual(keys(off.body()), [])
    assert.lengthOf(off.body().decision.parts, 1)
  })

  test('a converted link survives a rename, with no stale part in the review', async ({
    client,
    assert,
  }) => {
    const { user, project, view } = await setup(client, 'elements-rename@example.com')
    const created = await create(client, user, project.id, {
      status: 'accepted',
      chosen: 'Postgres',
      diagramIds: [view.id],
      parts: [{ diagramId: view.id, type: 'element', label: 'Database' }],
    })
    assert.deepEqual(keys(created.body()), ['db'])

    await renameInModel(project, 'db', 'Ledger')

    const listed = await client.get(`/projects/${project.id}/decisions`).headers(json).loginAs(user)
    assert.deepEqual(listed.body().data[0].elements, [
      { id: created.body().decision.elements[0].id, key: 'db', label: 'Ledger', kind: 'container' },
    ])
    assert.equal(
      await DecisionPart.query()
        .where('decisionId', created.body().decision.id)
        .count('* as total')
        .then((rows) => Number(rows[0].$extras.total)),
      0,
    )
    const review = await client
      .get(`/projects/${project.id}/design-review`)
      .headers(json)
      .loginAs(user)
    review.assertStatus(200)
    assert.notInclude(
      review.body().findings.map((finding: { kind: string }) => finding.kind),
      'stale_part',
    )
  })

  test('reaches the readers of the design for a model or an agent', async ({ client, assert }) => {
    const { user, project, secret, linked, ids } = await setup(
      client,
      'elements-readers@example.com',
    )
    await create(client, user, project.id, {
      status: 'accepted',
      chosen: 'Postgres',
      elements: [ids.db],
    })
    await create(client, user, project.id, { title: 'Plain' })

    const architectureRow = await Architecture.findOrFail(linked.id)
    const design = await projectDesign(architectureRow)
    assert.deepEqual(
      design?.decisions.map((decision) => decision.elements),
      [[{ key: 'db', label: 'Database' }], undefined],
    )
    const context = await agentContextDesign(project.id, user.id)
    assert.deepEqual(context.decisions, [
      {
        title: 'Where are orders kept?',
        chosen: 'Postgres',
        consequences: null,
        elements: ['Database'],
      },
    ])

    const mcp = await client
      .post('/mcp')
      .header('accept', 'application/json, text/event-stream')
      .header('authorization', `Bearer ${secret}`)
      .json({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'list_decisions', arguments: { projectId: project.id } },
      })
    mcp.assertStatus(200)
    const listed = JSON.parse(mcp.body().result.content[0].text)
    assert.deepEqual(
      listed.map((decision: { elements: { key: string }[] }) =>
        decision.elements.map((element) => element.key),
      ),
      [['db'], []],
    )
  })
})
