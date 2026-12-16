import db from '@adonisjs/lucid/services/db'
import type { C4Diagram } from '@coreloom-uml/uml'
import { test } from '@japa/runner'
import ModelElement from '#app/model/models/model-element'
import ModelRelation from '#app/model/models/model-relation'
import { createElement, createRelation, updateRelation } from '#app/model/services/model-writes'
import type User from '#app/users/models/user'
import {
  itemsOf,
  paymentsBatch,
  proposalRow,
  proposalSetup,
  propose,
  tryPropose,
} from '#tests/helpers/architecture-proposals'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import {
  addView,
  architecture,
  c4,
  elementOf,
  json,
  renameInModel,
  saveView,
  storedView,
} from '#tests/helpers/model-views'

type Client = Parameters<typeof proposalSetup>[0]

const accept = (client: Client, user: User, itemId: number) =>
  client.post(`/proposal-items/${itemId}/accept`).headers(json).loginAs(user)
const reject = (client: Client, user: User, itemId: number) =>
  client.post(`/proposal-items/${itemId}/reject`).headers(json).loginAs(user)

const c4Of = async (id: number) => (await storedView(id)).content as C4Diagram

/** A text-only update of `payments`, which `paymentsBatch` creates. */
const DESCRIBE = { op: 'update_element', key: 'payments', description: 'Takes the payments.' }
/** A relation between two elements of the setup, not in the model yet. */
const REFUNDS = { op: 'create_relation', fromKey: 'api', toKey: 'stripe', label: 'Refunds' }
const REFUNDS_HTTPS = { ...REFUNDS, op: 'update_relation', technology: 'HTTPS' }

test.group('Architecture proposals - review', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('the exit criterion: accept the component, refuse its relation, accept its box', async ({
    client,
    assert,
  }) => {
    const {
      user,
      project,
      architecture: linked,
      components,
    } = await proposalSetup(client, 'proposals-exit@example.com')
    const { proposal } = await propose(project, paymentsBatch(components.id))
    const [create, relation, box] = await itemsOf(proposal)
    assert.deepEqual(box.dependsOn, [create.id])
    assert.deepEqual(relation.dependsOn, [create.id])

    const accepted = await accept(client, user, create.id)
    accepted.assertStatus(200)
    assert.equal(accepted.body().item.status, 'accepted')
    const refused = await reject(client, user, relation.id)
    refused.assertStatus(200)
    assert.deepEqual(refused.body().cascaded, [])
    const shown = await accept(client, user, box.id)
    shown.assertStatus(200)
    assert.equal(shown.body().proposal.status, 'settled')
    assert.deepEqual(shown.body().proposal.counts, {
      pending: 0,
      accepted: 2,
      rejected: 1,
      stale: 0,
      failed: 0,
    })

    const payments = await elementOf(project.id, 'payments')
    const api = await elementOf(project.id, 'api')
    assert.equal(payments.parentId, api.id)
    assert.equal(payments.kind, 'component')
    assert.isNull(await ModelRelation.query().where('fromId', payments.id).first())
    const view = await c4Of(components.id)
    assert.deepInclude(
      view.elements.map((e) => [e.id, e.boundary]),
      ['payments', 'api'],
    )
    assert.equal((await storedView(components.id)).version, components.version + 1)

    // Indexed, and served hydrated: the label is the model's, read again at each read.
    const indexed = await db
      .from('model_view_elements')
      .where('diagram_id', components.id)
      .where('element_id', payments.id)
    assert.lengthOf(indexed, 1)
    await renameInModel(project, 'payments', 'Payments and refunds')
    const read = await client.get(`/architectures/${linked.id}`).headers(json).loginAs(user)
    read.assertStatus(200)
    const served = read
      .body()
      .architecture.diagrams.find((d: { id: number }) => d.id === components.id)
    assert.equal(
      served.content.elements.find((e: { id: string }) => e.id === 'payments').label,
      'Payments and refunds',
    )
    const settled = await proposalRow(proposal.id)
    assert.equal(settled.status, 'settled')
    assert.isNotNull(settled.settledAt)
  })

  test('refusing an operation refuses what needs it', async ({ client, assert }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-cascade@example.com',
    )
    const { proposal } = await propose(project, paymentsBatch(components.id))
    const [create, relation, box] = await itemsOf(proposal)

    const refused = await reject(client, user, create.id)
    refused.assertStatus(200)
    assert.sameMembers(refused.body().cascaded, [relation.id, box.id])
    const items = await itemsOf(proposal)
    assert.deepEqual(
      items.map((item) => [item.status, item.blocksResend]),
      [
        ['rejected', true],
        ['rejected', false],
        ['rejected', false],
      ],
    )
    assert.equal((await proposalRow(proposal.id)).status, 'settled')
    assert.isNull(await ModelElement.query().where('key', 'payments').first())
  })

  test('accepting a relation before the element it needs answers 409 depends_on', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(client, 'proposals-deps@example.com')
    const { proposal } = await propose(project, paymentsBatch(components.id))
    const [, relation] = await itemsOf(proposal)

    const early = await accept(client, user, relation.id)
    early.assertStatus(409)
    assert.equal(early.body().error.code, 'depends_on')
    assert.deepEqual(early.body().error.positions, [0])
    assert.equal((await itemsOf(proposal))[1].status, 'pending')
  })

  test('an element edited by hand since the sending makes its operation stale', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-stale@example.com')
    const { proposal } = await propose(project, [
      { op: 'update_element', key: 'api', technology: 'Go', status: 'planned' },
    ])
    const [item] = await itemsOf(proposal)
    await renameInModel(project, 'api', 'Backend API')

    const stale = await accept(client, user, item.id)
    stale.assertStatus(409)
    assert.equal(stale.body().error.code, 'stale')
    assert.equal(stale.body().item.status, 'stale')
    const api = await elementOf(project.id, 'api')
    assert.isNull(api.technology)
    assert.equal(api.status, 'current')
    assert.equal((await proposalRow(proposal.id)).status, 'settled')
  })

  test('a view saved since the sending makes its add_to_view stale', async ({ client, assert }) => {
    const {
      user,
      project,
      architecture: linked,
      components,
    } = await proposalSetup(client, 'proposals-stale-view@example.com')
    const { proposal } = await propose(project, paymentsBatch(components.id))
    const [create, , box] = await itemsOf(proposal)
    ;(await accept(client, user, create.id)).assertStatus(200)
    const saved = await saveView(client, user, linked.id, components.id, {
      content: { ...(await c4Of(components.id)), title: 'API components' } as C4Diagram,
      version: components.version,
    })
    saved.assertStatus(200)

    const stale = await accept(client, user, box.id)
    stale.assertStatus(409)
    assert.equal(stale.body().error.code, 'stale')
    assert.notInclude(
      (await c4Of(components.id)).elements.map((e) => e.id),
      'payments',
    )
  })

  test('a view operation on an unlinked architecture is refused when proposed', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-unlinked@example.com')
    const other = await architecture(client, user, project.id)
    const view = (await addView(client, user, other.id, c4([{ id: 'api', label: 'API' }]))).diagram
    await db.from('architectures').where('id', other.id).update({ model_linked_at: null })

    const result = await tryPropose(project, [
      { op: 'remove_from_view', viewId: view.id, key: 'api' },
    ])
    assert.isFalse(result.ok)
    if (result.ok || result.reason !== 'invalid') throw new Error('expected a refusal')
    assert.deepEqual(
      result.problems.map((problem) => problem.code),
      ['view_not_linked'],
    )
    assert.include(result.problems[0].message, 'not linked to the model yet')
  })

  test('an architecture moved out of its project since makes the accept fail conflict', async ({
    client,
    assert,
  }) => {
    const {
      user,
      project,
      architecture: linked,
      components,
    } = await proposalSetup(client, 'proposals-moved@example.com')
    const { proposal } = await propose(project, [
      { op: 'remove_from_view', viewId: components.id, key: 'orders' },
    ])
    const [item] = await itemsOf(proposal)
    const moved = await client
      .patch(`/architectures/${linked.id}`)
      .headers(json)
      .loginAs(user)
      .json({ projectId: null })
    moved.assertStatus(200)
    const before = await storedView(components.id)

    const failed = await accept(client, user, item.id)
    failed.assertStatus(409)
    assert.equal(failed.body().error.code, 'failed')
    assert.equal(failed.body().error.failure, 'conflict')
    assert.equal(failed.body().item.status, 'failed')
    const after = await storedView(components.id)
    assert.equal(after.version, before.version)
    assert.deepEqual(after.content, before.content)
  })

  test('a key changed by the owner since the sending is read as the key it is now', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-rename@example.com',
    )
    const { proposal } = await propose(project, paymentsBatch(components.id).slice(0, 1))
    const refusedBatch = [{ op: 'update_element', key: 'api', status: 'planned' }]
    const { proposal: refusedProposal } = await propose(project, refusedBatch)
    const [refusedItem] = await itemsOf(refusedProposal)
    ;(await reject(client, user, refusedItem.id)).assertStatus(200)
    const api = await elementOf(project.id, 'api')

    const renamed = await client
      .put(`/projects/${project.id}/model/elements/${api.id}/key`)
      .headers(json)
      .loginAs(user)
      .json({ key: 'backend' })
    renamed.assertStatus(200)

    const [create] = await itemsOf(proposal)
    ;(await accept(client, user, create.id)).assertStatus(200)
    const payments = await elementOf(project.id, 'payments')
    assert.equal(payments.parentId, api.id)

    // The refusal named `api` by its id: the same operation on `backend` stays refused.
    const again = await tryPropose(project, [
      { op: 'update_element', key: 'backend', status: 'planned' },
    ])
    assert.isFalse(again.ok)
    if (again.ok || again.reason !== 'empty') throw new Error('expected nothing to propose')
    assert.deepEqual(again.dropped, [{ position: 0, op: 'update_element', reason: 'refused' }])
  })

  test('an accepted remove_relation leaves the views that drew it, for good', async ({
    client,
    assert,
  }) => {
    const {
      user,
      project,
      architecture: linked,
      containers,
    } = await proposalSetup(client, 'proposals-remove-relation@example.com')
    const { proposal } = await propose(project, [
      { op: 'remove_relation', fromKey: 'api', toKey: 'stripe', label: 'Calls' },
    ])
    const [item] = await itemsOf(proposal)

    ;(await accept(client, user, item.id)).assertStatus(200)
    const api = await elementOf(project.id, 'api')
    assert.isNull(await ModelRelation.query().where('fromId', api.id).first())
    const view = await storedView(containers.id)
    assert.deepEqual((view.content as C4Diagram).relations, [])

    // Saving the view again does not bring it back.
    const saved = await saveView(client, user, linked.id, containers.id, {
      content: view.content as C4Diagram,
      version: view.version,
    })
    saved.assertStatus(200)
    assert.isNull(await ModelRelation.query().where('fromId', api.id).first())
  })

  test('a container without a parent is accepted', async ({ client, assert }) => {
    const { user, project } = await proposalSetup(client, 'proposals-no-parent@example.com')
    const { proposal } = await propose(project, [
      { op: 'create_element', key: 'worker', kind: 'container', label: 'Worker' },
    ])
    const [item] = await itemsOf(proposal)

    ;(await accept(client, user, item.id)).assertStatus(200)
    const worker = await elementOf(project.id, 'worker')
    assert.isNull(worker.parentId)
  })

  test('a deprecation is a status change and leaves the views as they are', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-deprecate@example.com',
    )
    const { proposal } = await propose(project, [{ op: 'deprecate_element', key: 'orders' }])
    const [item] = await itemsOf(proposal)
    const before = await storedView(components.id)

    ;(await accept(client, user, item.id)).assertStatus(200)
    assert.equal((await elementOf(project.id, 'orders')).status, 'deprecated')
    assert.equal((await storedView(components.id)).version, before.version)
  })

  test('an accepted operation the model no longer takes fails invalid and writes nothing', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-invalid@example.com')
    const { proposal } = await propose(project, [
      { op: 'create_element', key: 'billing', kind: 'container', label: 'Billing' },
    ])
    const [item] = await itemsOf(proposal)
    // The owner draws the same key by hand meanwhile, as another kind.
    await ModelElement.create({
      projectId: project.id,
      userId: user.id,
      key: 'billing',
      kind: 'system',
      parentId: null,
      label: 'Billing',
      description: null,
      technology: null,
      external: false,
      shape: null,
      status: 'current',
      owner: null,
      tags: [],
      links: [],
      revision: 1,
    })

    const failed = await accept(client, user, item.id)
    failed.assertStatus(422)
    assert.equal(failed.body().error.failure, 'invalid')
    assert.equal(failed.body().error.problems[0].code, 'duplicate_key')
    assert.equal((await elementOf(project.id, 'billing')).kind, 'system')
  })

  test('an update of an element created in the same batch is accepted once it exists', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-same-batch-update@example.com',
    )
    const { proposal } = await propose(project, [paymentsBatch(components.id)[0], DESCRIBE])
    const [create, update] = await itemsOf(proposal)
    assert.deepEqual(update.dependsOn, [create.id])
    ;(await accept(client, user, create.id)).assertStatus(200)

    const accepted = await accept(client, user, update.id)
    accepted.assertStatus(200)
    assert.equal(accepted.body().item.status, 'accepted')
    const payments = await elementOf(project.id, 'payments')
    assert.equal(payments.description, DESCRIBE.description)
    assert.equal(accepted.body().item.elementId, payments.id)
    assert.equal(accepted.body().item.before.key, 'payments')
  })

  test('a deprecation of an element created in the same batch is accepted', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-same-batch-deprecate@example.com',
    )
    const { proposal } = await propose(project, [
      paymentsBatch(components.id)[0],
      { op: 'deprecate_element', key: 'payments' },
    ])
    const [create, deprecate] = await itemsOf(proposal)
    ;(await accept(client, user, create.id)).assertStatus(200)

    ;(await accept(client, user, deprecate.id)).assertStatus(200)
    assert.equal((await elementOf(project.id, 'payments')).status, 'deprecated')
  })

  test('an element of the batch edited by hand after its creation makes its update stale', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-same-batch-stale@example.com',
    )
    const { proposal } = await propose(project, [paymentsBatch(components.id)[0], DESCRIBE])
    const [create, update] = await itemsOf(proposal)
    ;(await accept(client, user, create.id)).assertStatus(200)
    await renameInModel(project, 'payments', 'Billing')

    const stale = await accept(client, user, update.id)
    stale.assertStatus(409)
    assert.equal(stale.body().error.code, 'stale')
    assert.isNull((await elementOf(project.id, 'payments')).description)
  })

  test('a creation already true of the model binds its update to the element that holds it', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-same-batch-noop@example.com',
    )
    const { proposal } = await propose(project, [paymentsBatch(components.id)[0], DESCRIBE])
    const [create, update] = await itemsOf(proposal)
    // The owner draws the same component by hand meanwhile: the creation changes nothing now.
    const api = await elementOf(project.id, 'api')
    const made = await createElement(project, {
      key: 'payments',
      kind: 'component',
      parentId: api.id,
      label: 'Payments',
    })
    if (!made.ok) throw new Error('could not draw payments')

    const accepted = await accept(client, user, create.id)
    accepted.assertStatus(200)
    assert.equal(accepted.body().item.elementId, made.value.id)
    ;(await accept(client, user, update.id)).assertStatus(200)
    assert.equal((await elementOf(project.id, 'payments')).description, DESCRIBE.description)
  })

  test('a relation creation already true of the model binds its update to that relation', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(
      client,
      'proposals-same-batch-relation-noop@example.com',
    )
    const { proposal } = await propose(project, [REFUNDS, REFUNDS_HTTPS])
    const [create, update] = await itemsOf(proposal)
    // The owner draws the same relation by hand meanwhile: the creation changes nothing now.
    const api = await elementOf(project.id, 'api')
    const stripe = await elementOf(project.id, 'stripe')
    const made = await createRelation(project, {
      fromId: api.id,
      toId: stripe.id,
      label: 'Refunds',
    })
    if (!made.ok) throw new Error('could not draw the relation')

    const accepted = await accept(client, user, create.id)
    accepted.assertStatus(200)
    assert.equal(accepted.body().item.relationId, made.value.id)
    ;(await accept(client, user, update.id)).assertStatus(200)
    await made.value.refresh()
    assert.equal(made.value.technology, 'HTTPS')
  })

  test('an update of a relation created in the same batch is accepted once it exists', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(
      client,
      'proposals-same-batch-relation@example.com',
    )
    const { proposal } = await propose(project, [REFUNDS, REFUNDS_HTTPS])
    const [create, update] = await itemsOf(proposal)
    assert.deepEqual(update.dependsOn, [create.id])
    ;(await accept(client, user, create.id)).assertStatus(200)

    const accepted = await accept(client, user, update.id)
    accepted.assertStatus(200)
    const refunds = await ModelRelation.query()
      .where('projectId', project.id)
      .where('label', 'Refunds')
      .firstOrFail()
    assert.equal(refunds.technology, 'HTTPS')
    assert.equal(accepted.body().item.relationId, refunds.id)
  })

  test('a relation of the batch edited by hand after its creation makes its update stale', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(
      client,
      'proposals-same-batch-relation-stale@example.com',
    )
    const { proposal } = await propose(project, [REFUNDS, REFUNDS_HTTPS])
    const [create, update] = await itemsOf(proposal)
    ;(await accept(client, user, create.id)).assertStatus(200)
    const refunds = await ModelRelation.query()
      .where('projectId', project.id)
      .where('label', 'Refunds')
      .firstOrFail()
    const edited = await updateRelation(project, refunds.id, { technology: 'gRPC' })
    if (!edited.ok) throw new Error('could not edit the relation')

    const stale = await accept(client, user, update.id)
    stale.assertStatus(409)
    assert.equal(stale.body().error.code, 'stale')
    await refunds.refresh()
    assert.equal(refunds.technology, 'gRPC')
  })

  test('a removal of a relation created in the same batch is accepted once it exists', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(
      client,
      'proposals-same-batch-relation-remove@example.com',
    )
    const { proposal } = await propose(project, [REFUNDS, { ...REFUNDS, op: 'remove_relation' }])
    const [create, remove] = await itemsOf(proposal)
    ;(await accept(client, user, create.id)).assertStatus(200)

    ;(await accept(client, user, remove.id)).assertStatus(200)
    assert.isNull(
      await ModelRelation.query().where('projectId', project.id).where('label', 'Refunds').first(),
    )
  })

  test('a move under an element created in the same batch is accepted once it exists', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-same-batch-parent@example.com')
    const { proposal } = await propose(project, [
      { op: 'create_element', key: 'billing', kind: 'container', label: 'Billing' },
      { op: 'update_element', key: 'orders', parentKey: 'billing' },
    ])
    const [create, move] = await itemsOf(proposal)
    assert.deepEqual(move.dependsOn, [create.id])
    ;(await accept(client, user, create.id)).assertStatus(200)

    ;(await accept(client, user, move.id)).assertStatus(200)
    const billing = await elementOf(project.id, 'billing')
    assert.equal((await elementOf(project.id, 'orders')).parentId, billing.id)
  })

  test('accepting twice answers 409 not_pending', async ({ client, assert }) => {
    const { user, project } = await proposalSetup(client, 'proposals-twice@example.com')
    const { proposal } = await propose(project, [
      { op: 'create_element', key: 'worker', kind: 'container', label: 'Worker' },
    ])
    const [item] = await itemsOf(proposal)
    ;(await accept(client, user, item.id)).assertStatus(200)

    const again = await accept(client, user, item.id)
    again.assertStatus(409)
    assert.equal(again.body().error.code, 'not_pending')
    assert.lengthOf(
      await ModelElement.query().where('projectId', project.id).where('key', 'worker'),
      1,
    )
  })
})
