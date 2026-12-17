import db from '@adonisjs/lucid/services/db'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import { type DroppedReason, PROPOSAL_LIMITS } from '#app/architecture-proposals/constants/proposal'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import ModelRelation from '#app/model/models/model-relation'
import {
  createElement,
  createRelation,
  updateElement,
  updateRelation,
} from '#app/model/services/model-writes'
import Project from '#app/projects/models/project'
import type User from '#app/users/models/user'
import {
  itemsOf,
  paymentsBatch,
  proposalSetup,
  propose,
  tryPropose,
} from '#tests/helpers/architecture-proposals'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { elementOf, json, renameInModel } from '#tests/helpers/model-views'

type Client = Parameters<typeof proposalSetup>[0]

const reject = (client: Client, user: User, itemId: number) =>
  client.post(`/proposal-items/${itemId}/reject`).headers(json).loginAs(user)

/** Proposes `changes` once, refuses its only operation, and answers that operation. */
async function proposeAndRefuse(
  client: Client,
  user: User,
  project: Parameters<typeof propose>[0],
  changes: unknown[],
) {
  const { proposal } = await propose(project, changes)
  const [item] = await itemsOf(proposal)
  ;(await reject(client, user, item.id)).assertStatus(200)
  return item
}

const accept = (client: Client, user: User, itemId: number) =>
  client.post(`/proposal-items/${itemId}/accept`).headers(json).loginAs(user)

const proposeAgain = (client: Client, user: User, itemId: number) =>
  client.post(`/proposal-items/${itemId}/propose-again`).headers(json).loginAs(user)

/** The owner changes an element's key, as its sheet does. */
async function changeKey(client: Client, user: User, projectId: number, from: string, to: string) {
  const element = await elementOf(projectId, from)
  ;(
    await client
      .put(`/projects/${projectId}/model/elements/${element.id}/key`)
      .headers(json)
      .loginAs(user)
      .json({ key: to })
  ).assertStatus(200)
}

/** The exit criterion's relation, as `paymentsBatch` sends it. */
const CHARGES = { op: 'create_relation', fromKey: 'payments', toKey: 'stripe', label: 'Charges' }

/** A relation between two elements of the setup, not in the model yet, and its technology. */
const REFUNDS = { op: 'create_relation', fromKey: 'api', toKey: 'stripe', label: 'Refunds' }
const REFUNDS_HTTPS = { ...REFUNDS, op: 'update_relation', technology: 'HTTPS' }

/** A text-only update of `payments`, which `paymentsBatch` creates. */
const DESCRIBE = { op: 'update_element', key: 'payments', description: 'Takes the payments.' }

type ProposalProject = Parameters<typeof propose>[0]

/** The owner draws `payments` by hand, as `paymentsBatch` would create it. */
async function drawPayments(project: ProposalProject) {
  const api = await elementOf(project.id, 'api')
  const made = await createElement(project, {
    key: 'payments',
    kind: 'component',
    parentId: api.id,
    label: 'Payments',
  })
  if (!made.ok) throw new Error('Could not draw payments')
}

/** The owner edits `payments`' description by hand, a field `paymentsBatch` does not send. */
async function describeByHand(project: ProposalProject, description: string) {
  const payments = await elementOf(project.id, 'payments')
  const written = await updateElement(project, payments.id, { description })
  if (!written.ok) throw new Error(`Could not describe payments: ${written.reason}`)
}

/** The owner draws the `REFUNDS` relation by hand, with the values the batch sends. */
async function drawRefunds(project: ProposalProject) {
  const api = await elementOf(project.id, 'api')
  const stripe = await elementOf(project.id, 'stripe')
  const made = await createRelation(project, { fromId: api.id, toId: stripe.id, label: 'Refunds' })
  if (!made.ok) throw new Error('Could not draw the relation')
}

/** The owner sets the technology of the project's relation of that label by hand. */
async function relabelTechnology(projectId: number, label: string, technology: string) {
  const relation = await ModelRelation.query()
    .where('projectId', projectId)
    .where('label', label)
    .firstOrFail()
  const project = await Project.findOrFail(projectId)
  const written = await updateRelation(project, relation.id, { technology })
  if (!written.ok) throw new Error(`Could not edit ${label}: ${written.reason}`)
}

/** Whether the batch is answered `empty` with its only operation dropped for `reason`. */
async function droppedAs(
  project: Parameters<typeof propose>[0],
  changes: unknown[],
  reason: DroppedReason,
) {
  const result = await tryPropose(project, changes)
  return !result.ok && result.reason === 'empty' && result.dropped[0]?.reason === reason
}

/** Whether the batch is answered `empty` with its only operation dropped as `refused`. */
const droppedAsRefused = (project: Parameters<typeof propose>[0], changes: unknown[]) =>
  droppedAs(project, changes, 'refused')

test.group('Architecture proposals - refusals', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('a refusal outlives the pruning of its proposal', async ({ client, assert }) => {
    const { user, project } = await proposalSetup(client, 'proposals-refusal-prune@example.com')
    const refusedBatch = [
      { op: 'create_element', key: 'worker', kind: 'container', label: 'Worker' },
    ]
    const refused = await proposeAndRefuse(client, user, project, refusedBatch)
    // The refused proposal is the oldest ended one, the others ended after it and before now.
    await ArchitectureProposal.query()
      .where('id', refused.architectureProposalId)
      .update({ settledAt: DateTime.fromISO('2020-01-01T00:00:00Z').toJSDate() })
    const later = DateTime.now().minus({ hours: 1 })
    await ArchitectureProposal.createMany(
      Array.from({ length: PROPOSAL_LIMITS.settledKept }, (_, i) => ({
        projectId: project.id,
        userId: user.id,
        origin: 'agent' as const,
        status: 'settled' as const,
        summary: `Later ${i}`,
        apiTokenId: null,
        agentLabel: 'Claude',
        codeMapId: null,
        baseCodeMapId: null,
        branch: null,
        commitSha: null,
        modelRevision: null,
        settledAt: later.plus({ seconds: i }),
      })),
    )
    // One more proposal ends: the oldest ended one, the refused one, is pruned.
    await proposeAndRefuse(client, user, project, [
      { op: 'create_element', key: 'queue', kind: 'container', label: 'Queue' },
    ])
    assert.isNull(await ArchitectureProposalItem.find(refused.id))

    assert.isTrue(await droppedAsRefused(project, refusedBatch))
  })

  test('the proposal a gesture just ended is never pruned with the oldest', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-prune-keep@example.com')
    const { proposal } = await propose(project, [
      { op: 'create_element', key: 'worker', kind: 'container', label: 'Worker' },
    ])
    const [item] = await itemsOf(proposal)
    // 200 proposals that read as ended after it (clocks are not monotonic across hosts).
    const after = DateTime.now().plus({ hours: 1 })
    await ArchitectureProposal.createMany(
      Array.from({ length: PROPOSAL_LIMITS.settledKept }, (_, i) => ({
        projectId: project.id,
        userId: user.id,
        origin: 'agent' as const,
        status: 'settled' as const,
        summary: `After ${i}`,
        apiTokenId: null,
        agentLabel: 'Claude',
        codeMapId: null,
        baseCodeMapId: null,
        branch: null,
        commitSha: null,
        modelRevision: null,
        settledAt: after.plus({ seconds: i }),
      })),
    )

    const refused = await reject(client, user, item.id)
    refused.assertStatus(200)
    assert.equal(refused.body().proposal.status, 'settled')
    assert.isNotNull(await ArchitectureProposal.find(proposal.id))
  })

  test('refusing a text-only update blocks it while the element stays as it was', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-refusal-text@example.com')
    const texts = [{ op: 'update_element', key: 'api', technology: 'Go' }]
    await proposeAndRefuse(client, user, project, texts)

    assert.isTrue(await droppedAsRefused(project, texts))
    await renameInModel(project, 'api', 'Backend API')
    const again = await propose(project, texts)
    assert.lengthOf(again.kept, 1)
  })

  test('refusing a structural update blocks it even after the element changed', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-refusal-structure@example.com')
    const structural = [{ op: 'update_element', key: 'api', status: 'planned' }]
    await proposeAndRefuse(client, user, project, structural)

    await renameInModel(project, 'api', 'Backend API')
    assert.isTrue(await droppedAsRefused(project, structural))
  })

  test("refusing a relation's technology blocks it while the relation stays as it was", async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-refusal-relation@example.com')
    const texts = [
      {
        op: 'update_relation',
        fromKey: 'api',
        toKey: 'stripe',
        label: 'Calls',
        technology: 'HTTPS',
      },
    ]
    await proposeAndRefuse(client, user, project, texts)
    assert.isTrue(await droppedAsRefused(project, texts))

    const relations = await client.get(`/projects/${project.id}/model`).headers(json).loginAs(user)
    const relation = relations.body().relations[0] as { id: number }
    ;(
      await client
        .patch(`/projects/${project.id}/model/relations/${relation.id}`)
        .headers(json)
        .loginAs(user)
        .json({ technology: 'gRPC' })
    ).assertStatus(200)
    const again = await propose(project, texts)
    assert.lengthOf(again.kept, 1)
  })

  test('a refused relation stays refused once the element it names is accepted', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-refusal-created@example.com',
    )
    const { proposal } = await propose(project, paymentsBatch(components.id))
    const [create, relation, box] = await itemsOf(proposal)
    ;(await accept(client, user, create.id)).assertStatus(200)
    ;(await reject(client, user, relation.id)).assertStatus(200)
    ;(await accept(client, user, box.id)).assertStatus(200)

    assert.isTrue(await droppedAsRefused(project, [CHARGES]))
    ;(await proposeAgain(client, user, relation.id)).assertStatus(200)
    const again = await propose(project, [CHARGES])
    assert.lengthOf(again.kept, 1)
  })

  test('a relation refused before its element is accepted stays refused after', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-refusal-created-later@example.com',
    )
    const { proposal } = await propose(project, paymentsBatch(components.id).slice(0, 2))
    const [create, relation] = await itemsOf(proposal)
    ;(await reject(client, user, relation.id)).assertStatus(200)
    ;(await accept(client, user, create.id)).assertStatus(200)

    assert.isTrue(await droppedAsRefused(project, [CHARGES]))
    ;(await proposeAgain(client, user, relation.id)).assertStatus(200)
    const again = await propose(project, [CHARGES])
    assert.lengthOf(again.kept, 1)
  })

  test('a relation refused before its element is accepted, then renamed, stays refused', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-refusal-created-later-rename@example.com',
    )
    const { proposal } = await propose(project, paymentsBatch(components.id).slice(0, 2))
    const [create, relation] = await itemsOf(proposal)
    ;(await reject(client, user, relation.id)).assertStatus(200)
    ;(await accept(client, user, create.id)).assertStatus(200)
    await changeKey(client, user, project.id, 'payments', 'billing')

    assert.isTrue(await droppedAsRefused(project, [{ ...CHARGES, fromKey: 'billing' }]))
  })

  test('a refused text-only update of an element of its batch blocks while it stays as it was', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-refusal-created-text@example.com',
    )
    const describe = { op: 'update_element', key: 'payments', description: 'Takes the payments.' }
    const { proposal } = await propose(project, [paymentsBatch(components.id)[0], describe])
    const [create, update] = await itemsOf(proposal)
    ;(await accept(client, user, create.id)).assertStatus(200)
    ;(await reject(client, user, update.id)).assertStatus(200)

    assert.isTrue(await droppedAsRefused(project, [describe]))
    await renameInModel(project, 'payments', 'Billing')
    const again = await propose(project, [describe])
    assert.lengthOf(again.kept, 1)
  })

  test('a text-only update refused before its element is accepted binds to that element', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-refusal-created-text-later@example.com',
    )
    const describe = { op: 'update_element', key: 'payments', description: 'Takes the payments.' }
    const { proposal } = await propose(project, [paymentsBatch(components.id)[0], describe])
    const [create, update] = await itemsOf(proposal)
    ;(await reject(client, user, update.id)).assertStatus(200)
    ;(await accept(client, user, create.id)).assertStatus(200)

    assert.isTrue(await droppedAsRefused(project, [describe]))
    await renameInModel(project, 'payments', 'Billing')
    const again = await propose(project, [describe])
    assert.lengthOf(again.kept, 1)
  })

  test('a refused technology of a relation of its batch blocks while it stays as it was', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-refusal-created-relation-text@example.com',
    )
    const technology = { ...CHARGES, op: 'update_relation', technology: 'HTTPS' }
    const { proposal } = await propose(project, [
      paymentsBatch(components.id)[0],
      CHARGES,
      technology,
    ])
    const [create, relation, update] = await itemsOf(proposal)
    ;(await accept(client, user, create.id)).assertStatus(200)
    ;(await accept(client, user, relation.id)).assertStatus(200)
    ;(await reject(client, user, update.id)).assertStatus(200)

    assert.isTrue(await droppedAsRefused(project, [technology]))
    const model = await client.get(`/projects/${project.id}/model`).headers(json).loginAs(user)
    const charges = (model.body().relations as { id: number; label: string }[]).find(
      (candidate) => candidate.label === 'Charges',
    )
    ;(
      await client
        .patch(`/projects/${project.id}/model/relations/${charges?.id}`)
        .headers(json)
        .loginAs(user)
        .json({ technology: 'gRPC' })
    ).assertStatus(200)
    const again = await propose(project, [technology])
    assert.lengthOf(again.kept, 1)
  })

  test('a technology refused before its relation of the batch is accepted binds to it', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(
      client,
      'proposals-refusal-relation-later@example.com',
    )
    const { proposal } = await propose(project, [REFUNDS, REFUNDS_HTTPS])
    const [relation, update] = await itemsOf(proposal)
    ;(await reject(client, user, update.id)).assertStatus(200)
    ;(await accept(client, user, relation.id)).assertStatus(200)

    assert.isTrue(await droppedAsRefused(project, [REFUNDS_HTTPS]))
    await relabelTechnology(project.id, 'Refunds', 'gRPC')
    const again = await propose(project, [REFUNDS_HTTPS])
    assert.lengthOf(again.kept, 1)
  })

  test('a technology refused before its relation and its element are accepted binds to it', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-refusal-relation-element-later@example.com',
    )
    const technology = { ...CHARGES, op: 'update_relation', technology: 'HTTPS' }
    const { proposal } = await propose(project, [
      paymentsBatch(components.id)[0],
      CHARGES,
      technology,
    ])
    const [create, relation, update] = await itemsOf(proposal)
    ;(await reject(client, user, update.id)).assertStatus(200)
    ;(await accept(client, user, create.id)).assertStatus(200)
    ;(await accept(client, user, relation.id)).assertStatus(200)

    assert.isTrue(await droppedAsRefused(project, [technology]))
    await relabelTechnology(project.id, 'Charges', 'gRPC')
    const again = await propose(project, [technology])
    assert.lengthOf(again.kept, 1)
  })

  test('a text-only refusal whose element was then drawn by hand binds to it when sent again', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-refusal-text-by-hand@example.com',
    )
    const { proposal } = await propose(project, [paymentsBatch(components.id)[0], DESCRIBE])
    const [create, update] = await itemsOf(proposal)
    ;(await reject(client, user, update.id)).assertStatus(200)
    ;(await reject(client, user, create.id)).assertStatus(200)
    await drawPayments(project)

    assert.isTrue(await droppedAsRefused(project, [DESCRIBE]))
    await renameInModel(project, 'payments', 'Billing')
    const again = await propose(project, [DESCRIBE])
    assert.lengthOf(again.kept, 1)
  })

  test('the bind made by a batch answered empty is kept', async ({ client, assert }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-refusal-bind-kept@example.com',
    )
    const { proposal } = await propose(project, [paymentsBatch(components.id)[0], DESCRIBE])
    const [create, update] = await itemsOf(proposal)
    ;(await reject(client, user, update.id)).assertStatus(200)
    ;(await reject(client, user, create.id)).assertStatus(200)
    await drawPayments(project)

    // Answered empty: the transaction that judged it rolled back, the bind did not.
    assert.isTrue(await droppedAsRefused(project, [DESCRIBE]))
    const payments = await elementOf(project.id, 'payments')
    const row = await db
      .from('architecture_proposal_refusals')
      .where('project_id', project.id)
      .where('element_id', payments.id)
      .first()
    assert.equal(Number(row?.element_revision), payments.revision)
    await renameInModel(project, 'payments', 'Billing')
    // Bound at the first sending: the element changed since, so the update is stored. Were it
    // bound only now, it would be bound to the edited element and dropped again.
    const again = await propose(project, [DESCRIBE])
    assert.lengthOf(again.kept, 1)
  })

  test('an element drawn by hand while its creation waits binds the refusal once', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-refusal-by-hand-pending@example.com',
    )
    const { proposal } = await propose(project, [paymentsBatch(components.id)[0], DESCRIBE])
    const [create, update] = await itemsOf(proposal)
    ;(await reject(client, user, update.id)).assertStatus(200)
    await drawPayments(project)

    assert.isTrue(await droppedAsRefused(project, [DESCRIBE]))
    // A field the creation does not send moves the element's revision since the bind, and the
    // creation stays already true of the model: accepted as a no-op, it keeps the condition the
    // re-send took instead of taking the element as it is now.
    await describeByHand(project, 'Edited by hand.')
    ;(await accept(client, user, create.id)).assertStatus(200)
    const again = await propose(project, [DESCRIBE])
    assert.lengthOf(again.kept, 1)
  })

  test('a no-op creation accepted before any re-send binds the refusal to the element', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-refusal-by-hand-accepted@example.com',
    )
    const { proposal } = await propose(project, [paymentsBatch(components.id)[0], DESCRIBE])
    const [create, update] = await itemsOf(proposal)
    ;(await reject(client, user, update.id)).assertStatus(200)
    await drawPayments(project)
    ;(await accept(client, user, create.id)).assertStatus(200)

    assert.isTrue(await droppedAsRefused(project, [DESCRIBE]))
    await describeByHand(project, 'Edited by hand.')
    const again = await propose(project, [DESCRIBE])
    assert.lengthOf(again.kept, 1)
  })

  test("a relation's technology refused before it was drawn by hand binds to it when sent again", async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(
      client,
      'proposals-refusal-relation-by-hand@example.com',
    )
    const { proposal } = await propose(project, [REFUNDS, REFUNDS_HTTPS])
    const [relation, update] = await itemsOf(proposal)
    ;(await reject(client, user, update.id)).assertStatus(200)
    ;(await reject(client, user, relation.id)).assertStatus(200)
    await drawRefunds(project)

    assert.isTrue(await droppedAsRefused(project, [REFUNDS_HTTPS]))
    await relabelTechnology(project.id, 'Refunds', 'gRPC')
    const again = await propose(project, [REFUNDS_HTTPS])
    assert.lengthOf(again.kept, 1)
  })

  test('a structural refusal recorded before its element existed blocks once drawn by hand', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-refusal-structural-by-hand@example.com',
    )
    const deprecate = { op: 'deprecate_element', key: 'payments' }
    const { proposal } = await propose(project, [paymentsBatch(components.id)[0], deprecate])
    const [create, deprecation] = await itemsOf(proposal)
    ;(await reject(client, user, deprecation.id)).assertStatus(200)
    ;(await reject(client, user, create.id)).assertStatus(200)
    await drawPayments(project)

    assert.isTrue(await droppedAsRefused(project, [deprecate]))
    await renameInModel(project, 'payments', 'Billing')
    assert.isTrue(await droppedAsRefused(project, [deprecate]))
  })

  test("the owner changing the element's key does not lift the refusal", async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-refusal-created-rename@example.com',
    )
    const { proposal } = await propose(project, paymentsBatch(components.id))
    const [create, relation, box] = await itemsOf(proposal)
    ;(await accept(client, user, create.id)).assertStatus(200)
    ;(await reject(client, user, relation.id)).assertStatus(200)
    ;(await accept(client, user, box.id)).assertStatus(200)
    await changeKey(client, user, project.id, 'payments', 'billing')

    assert.isTrue(await droppedAsRefused(project, [{ ...CHARGES, fromKey: 'billing' }]))
  })

  test('an operation stored before its element existed is still pending once it does', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-pending-created@example.com',
    )
    const { proposal } = await propose(project, paymentsBatch(components.id).slice(0, 2))
    const [create] = await itemsOf(proposal)
    ;(await accept(client, user, create.id)).assertStatus(200)

    assert.isTrue(await droppedAs(project, [CHARGES], 'already_pending'))
    await changeKey(client, user, project.id, 'payments', 'billing')
    assert.isTrue(await droppedAs(project, [{ ...CHARGES, fromKey: 'billing' }], 'already_pending'))
  })

  test('"Propose again" lifts a refusal for good', async ({ client, assert }) => {
    const { user, project } = await proposalSetup(client, 'proposals-refusal-lift@example.com')
    const structural = [{ op: 'update_element', key: 'api', status: 'planned' }]
    const refused = await proposeAndRefuse(client, user, project, structural)

    ;(
      await client.post(`/proposal-items/${refused.id}/propose-again`).headers(json).loginAs(user)
    ).assertStatus(200)
    const again = await propose(project, structural)
    assert.lengthOf(again.kept, 1)
  })
})
