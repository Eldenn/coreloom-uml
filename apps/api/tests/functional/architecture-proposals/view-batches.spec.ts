import type { C4Diagram } from '@coreloom-uml/uml'
import { test } from '@japa/runner'
import type User from '#app/users/models/user'
import { itemsOf, proposalSetup, propose } from '#tests/helpers/architecture-proposals'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { json, saveView, storedView } from '#tests/helpers/model-views'

type Client = Parameters<typeof proposalSetup>[0]

const accept = (client: Client, user: User, itemId: number) =>
  client.post(`/proposal-items/${itemId}/accept`).headers(json).loginAs(user)

const component = (key: string) => ({
  op: 'create_element',
  key,
  kind: 'component',
  parentKey: 'api',
  label: key.toUpperCase(),
})

test.group('Architecture proposals - several operations on one view', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('two add_to_view of one batch on one view are both accepted', async ({ client, assert }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-two-boxes@example.com',
    )
    const { proposal } = await propose(project, [
      component('payments'),
      component('refunds'),
      { op: 'add_to_view', viewId: components.id, key: 'payments' },
      { op: 'add_to_view', viewId: components.id, key: 'refunds' },
    ])
    const items = await itemsOf(proposal)

    for (const item of items) {
      const answer = await accept(client, user, item.id)
      answer.assertStatus(200)
      assert.equal(answer.body().item.status, 'accepted', `changes[${item.position}]`)
    }
    const view = await storedView(components.id)
    assert.equal(view.version, components.version + 2)
    assert.includeMembers(
      (view.content as C4Diagram).elements.map((e) => e.id),
      ['orders', 'payments', 'refunds'],
    )
  })

  test('a relation removal that rewrote a view does not make its add_to_view stale', async ({
    client,
    assert,
  }) => {
    const { user, project, containers } = await proposalSetup(
      client,
      'proposals-remove-then-add@example.com',
    )
    const { proposal } = await propose(project, [
      { op: 'remove_relation', fromKey: 'api', toKey: 'stripe', label: 'Calls' },
      { op: 'create_element', key: 'worker', kind: 'container', label: 'Worker' },
      { op: 'add_to_view', viewId: containers.id, key: 'worker' },
    ])
    const [removal, create, box] = await itemsOf(proposal)

    const removed = await accept(client, user, removal.id)
    removed.assertStatus(200)
    assert.equal((await storedView(containers.id)).version, containers.version + 1)
    ;(await accept(client, user, create.id)).assertStatus(200)
    const added = await accept(client, user, box.id)
    added.assertStatus(200)
    assert.include(
      ((await storedView(containers.id)).content as C4Diagram).elements.map((e) => e.id),
      'worker',
    )
  })

  test('a save by hand between two accepted operations still makes the next one stale', async ({
    client,
    assert,
  }) => {
    const {
      user,
      project,
      architecture: linked,
      components,
    } = await proposalSetup(client, 'proposals-hand-between@example.com')
    const { proposal } = await propose(project, [
      component('payments'),
      component('refunds'),
      { op: 'add_to_view', viewId: components.id, key: 'payments' },
      { op: 'add_to_view', viewId: components.id, key: 'refunds' },
    ])
    const [first, second, firstBox, secondBox] = await itemsOf(proposal)
    for (const item of [first, second, firstBox]) {
      ;(await accept(client, user, item.id)).assertStatus(200)
    }
    const now = await storedView(components.id)
    const saved = await saveView(client, user, linked.id, components.id, {
      content: { ...(now.content as C4Diagram), title: 'API components' },
      version: now.version,
    })
    saved.assertStatus(200)

    const stale = await accept(client, user, secondBox.id)
    stale.assertStatus(409)
    assert.equal(stale.body().error.code, 'stale')
  })
})
