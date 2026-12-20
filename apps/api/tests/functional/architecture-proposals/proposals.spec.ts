import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import type { CreatedApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'
import { PROPOSAL_LIMITS } from '#app/architecture-proposals/constants/proposal'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import DeliverWebhookJob from '#app/jobs/deliver-webhook_job'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import WebhookResolver from '#app/webhooks/services/webhook-resolver'
import {
  codeSource,
  itemsOf,
  paymentsBatch,
  proposalRow,
  proposalSetup,
  propose,
  tryPropose,
} from '#tests/helpers/architecture-proposals'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { elementsOf, json } from '#tests/helpers/model-views'
import { createTestWebhook, FakeWebhookResolver, stubDispatch } from '#tests/helpers/webhooks'

const element = (key: string) => ({
  op: 'create_element',
  key,
  kind: 'container',
  label: key.toUpperCase(),
})

test.group('Architecture proposals - creation', (group) => {
  let dispatched: ReturnType<typeof stubDispatch>
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    app.container.swap(
      WebhookResolver,
      () => new FakeWebhookResolver({ 'hooks.example.com': ['93.184.216.34'] }),
    )
    dispatched = stubDispatch(DeliverWebhookJob)
    return () => {
      app.container.restore(WebhookResolver)
      dispatched.restore()
    }
  })

  test('stores a batch apart from the model, with what each operation targets', async ({
    client,
    assert,
  }) => {
    const { project, components } = await proposalSetup(client, 'proposals-store@example.com')
    const keysBefore = (await elementsOf(project.id)).map((e) => e.key)

    const result = await propose(project, paymentsBatch(components.id))

    assert.deepEqual(
      result.kept.map((kept) => [kept.position, kept.op]),
      [
        [0, 'create_element'],
        [1, 'create_relation'],
        [2, 'add_to_view'],
      ],
    )
    assert.deepEqual(result.dropped, [])
    assert.deepEqual(
      (await elementsOf(project.id)).map((e) => e.key),
      keysBefore,
    )
    const proposal = await proposalRow(result.proposal.id)
    assert.equal(proposal.status, 'pending')
    assert.equal(proposal.agentLabel, 'Claude')
    assert.isNotNull(proposal.modelRevision)
    const [create, , box] = await itemsOf(proposal)
    assert.equal(
      create.keyRefs.api,
      (await elementsOf(project.id)).find((e) => e.key === 'api')?.id,
    )
    assert.equal(box.diagramId, components.id)
    assert.equal(box.base, components.version)
    assert.match(create.fingerprintHash, /^[0-9a-f]{64}$/)
  })

  test('drops no-ops and operations already pending, and refuses an empty batch', async ({
    client,
    assert,
  }) => {
    const { project } = await proposalSetup(client, 'proposals-dedup@example.com')
    await propose(project, [element('worker')])

    const second = await propose(project, [
      element('worker'),
      element('queue'),
      { op: 'update_element', key: 'api', label: 'API' },
    ])
    assert.deepEqual(second.dropped, [
      { position: 0, op: 'create_element', reason: 'already_pending' },
      { position: 2, op: 'update_element', reason: 'no_op' },
    ])
    assert.deepEqual(
      second.kept.map((kept) => kept.position),
      [1],
    )

    const empty = await tryPropose(project, [element('worker')])
    assert.isFalse(empty.ok)
    if (empty.ok || empty.reason !== 'empty') throw new Error('expected nothing to propose')
    assert.deepEqual(empty.dropped, [
      { position: 0, op: 'create_element', reason: 'already_pending' },
    ])
  })

  test('what needs a dropped operation is dropped with it, but not what needs a no-op', async ({
    client,
    assert,
  }) => {
    const { project } = await proposalSetup(client, 'proposals-dropped-deps@example.com')
    await propose(project, [element('worker')])

    const result = await propose(project, [
      element('worker'),
      { op: 'create_relation', fromKey: 'worker', toKey: 'stripe', label: 'Pays' },
      { op: 'create_element', key: 'api', kind: 'container', label: 'API' },
      { op: 'create_relation', fromKey: 'api', toKey: 'stripe', label: 'Refunds' },
    ])
    assert.deepEqual(result.dropped, [
      { position: 0, op: 'create_element', reason: 'already_pending' },
      { position: 1, op: 'create_relation', reason: 'depends_on_dropped', needs: [0] },
      { position: 2, op: 'create_element', reason: 'no_op' },
    ])
    const [kept] = await itemsOf(result.proposal)
    assert.equal(kept.position, 3)
    assert.deepEqual(kept.dependsOn, [])
  })

  test('a batch checkChangeSet refuses is not stored, with the problems by position', async ({
    client,
    assert,
  }) => {
    const { project } = await proposalSetup(client, 'proposals-invalid-batch@example.com')
    const result = await tryPropose(project, [
      { op: 'create_relation', fromKey: 'api', toKey: 'ghost', label: 'Calls' },
    ])
    assert.isFalse(result.ok)
    if (result.ok || result.reason !== 'invalid') throw new Error('expected a refusal')
    assert.equal(result.problems[0].index, 0)
    assert.include(result.problems[0].message, 'create it in the batch')
    assert.lengthOf(await ArchitectureProposal.query().where('projectId', project.id), 0)
  })

  test('a value that looks like a secret refuses the whole batch', async ({ client, assert }) => {
    const { project } = await proposalSetup(client, 'proposals-secret@example.com')
    const key = ['clu', 'abcdefghijklmnopqrstuvwxyz0123'].join('_')
    const result = await tryPropose(project, [{ ...element('worker'), description: `Uses ${key}` }])
    assert.isFalse(result.ok)
    if (result.ok || result.reason !== 'invalid') throw new Error('expected a refusal')
    assert.equal(result.problems[0].code, 'secret_like')
    assert.notInclude(JSON.stringify(result), key)
    assert.lengthOf(await ArchitectureProposal.query().where('projectId', project.id), 0)
  })

  test('an agent cannot send link_code; the parse names the operation', async ({
    client,
    assert,
  }) => {
    const { project } = await proposalSetup(client, 'proposals-link-code@example.com')
    const result = await tryPropose(project, [
      { op: 'link_code', key: 'api', codeKeyPattern: 'app:apps/api', match: 'exact' },
    ])
    assert.isFalse(result.ok)
    if (result.ok || result.reason !== 'invalid') throw new Error('expected a refusal')
    assert.equal(result.problems[0].index, 0)
  })

  test('accepting a link_code of the drift writes the link; again, it changes nothing', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-link-code-drift@example.com')
    const link = { op: 'link_code', key: 'api', codeKeyPattern: 'app:apps/api', match: 'exact' }
    const { proposal } = await propose(project, [link], await codeSource(project))
    const [item] = await itemsOf(proposal)

    const accepted = await client
      .post(`/proposal-items/${item.id}/accept`)
      .headers(json)
      .loginAs(user)
    accepted.assertStatus(200)
    assert.equal(accepted.body().item.status, 'accepted')
    const api = (await elementsOf(project.id)).find((element) => element.key === 'api')
    const links = await db.from('model_element_code_links').where('model_element_id', api?.id ?? 0)
    assert.deepEqual(
      links.map((row) => [row.code_key_pattern, row.match]),
      [['app:apps/api', 'exact']],
    )

    // The same link sent by a newer map: already true, accepted, nothing written twice.
    const again = await propose(project, [link], await codeSource(project, 'feature'))
    const [second] = await itemsOf(again.proposal)
    const noOp = await client
      .post(`/proposal-items/${second.id}/accept`)
      .headers(json)
      .loginAs(user)
    noOp.assertStatus(200)
    assert.lengthOf(
      await db.from('model_element_code_links').where('model_element_id', api?.id ?? 0),
      1,
    )
  })

  test('a link_code fails with why: a pattern another element holds, a prefix, a bad pattern', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-link-code-held@example.com')
    const orders = (await elementsOf(project.id)).find((element) => element.key === 'orders')
    await db.table('model_element_code_links').insert({
      model_element_id: orders?.id,
      project_id: project.id,
      user_id: user.id,
      code_key_pattern: 'app:apps/api',
      match: 'exact',
      created_at: new Date(),
      updated_at: new Date(),
    })
    const { proposal } = await propose(
      project,
      [
        { op: 'link_code', key: 'api', codeKeyPattern: 'app:apps/api', match: 'exact' },
        { op: 'link_code', key: 'api', codeKeyPattern: 'apps/api/', match: 'prefix' },
        { op: 'link_code', key: 'api', codeKeyPattern: 'route:apps/api GET /x', match: 'exact' },
      ],
      await codeSource(project),
    )
    const [held, prefix, bad] = await itemsOf(proposal)
    const accept = (id: number) =>
      client.post(`/proposal-items/${id}/accept`).headers(json).loginAs(user)

    const conflict = await accept(held.id)
    conflict.assertStatus(409)
    assert.equal(conflict.body().item.status, 'failed')
    assert.equal(conflict.body().item.failure, 'conflict')
    assert.equal(conflict.body().error.problems[0].code, 'code_pattern_held')
    assert.include(conflict.body().error.problems[0].message, 'orders')

    for (const [item, code] of [
      [prefix, 'code_match_unsupported'],
      [bad, 'code_pattern_invalid'],
    ] as const) {
      const refused = await accept(item.id)
      refused.assertStatus(422)
      assert.equal(refused.body().item.failure, 'invalid')
      assert.equal(refused.body().error.problems[0].code, code)
    }
    const api = (await elementsOf(project.id)).find((element) => element.key === 'api')
    assert.lengthOf(
      await db.from('model_element_code_links').where('model_element_id', api?.id ?? 0),
      0,
    )
  })

  test('the 11th pending agent proposal of a project is refused', async ({ client, assert }) => {
    const { project } = await proposalSetup(client, 'proposals-cap@example.com')
    for (let i = 0; i < PROPOSAL_LIMITS.agentPending; i++) {
      await propose(project, [element(`worker_${i}`)])
    }
    const refused = await tryPropose(project, [element('one_more')])
    assert.deepEqual(refused, { ok: false, reason: 'full' })
  })

  test('the 201st ended proposal deletes the oldest', async ({ client, assert }) => {
    const { user, project } = await proposalSetup(client, 'proposals-prune@example.com')
    const start = DateTime.fromISO('2026-01-01T00:00:00Z')
    const ended = await ArchitectureProposal.createMany(
      Array.from({ length: PROPOSAL_LIMITS.settledKept }, (_, i) => ({
        projectId: project.id,
        userId: user.id,
        origin: 'agent' as const,
        status: 'settled' as const,
        summary: `Old ${i}`,
        apiTokenId: null,
        agentLabel: 'Claude',
        codeMapId: null,
        baseCodeMapId: null,
        branch: null,
        commitSha: null,
        modelRevision: null,
        settledAt: start.plus({ minutes: i }),
      })),
    )
    const { proposal } = await propose(project, [element('worker')])
    const [item] = await itemsOf(proposal)

    ;(
      await client.post(`/proposal-items/${item.id}/reject`).headers(json).loginAs(user)
    ).assertStatus(200)
    const left = await ArchitectureProposal.query()
      .where('projectId', project.id)
      .whereIn('status', ['settled', 'superseded'])
    assert.lengthOf(left, PROPOSAL_LIMITS.settledKept)
    assert.notInclude(
      left.map((row) => row.id),
      ended[0].id,
    )
    assert.include(
      left.map((row) => row.id),
      proposal.id,
    )
  })

  test('a refused operation is dropped from the next batch until "Propose again"', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-again@example.com')
    const { proposal } = await propose(project, [element('worker')])
    const [item] = await itemsOf(proposal)
    ;(
      await client.post(`/proposal-items/${item.id}/reject`).headers(json).loginAs(user)
    ).assertStatus(200)

    // Its texts do not matter: the fingerprint holds the structure only.
    const dropped = await tryPropose(project, [
      { ...element('worker'), label: 'Background worker' },
    ])
    assert.isFalse(dropped.ok)
    if (dropped.ok || dropped.reason !== 'empty') throw new Error('expected nothing to propose')
    assert.deepEqual(dropped.dropped, [{ position: 0, op: 'create_element', reason: 'refused' }])

    const lifted = await client
      .post(`/proposal-items/${item.id}/propose-again`)
      .headers(json)
      .loginAs(user)
    lifted.assertStatus(200)
    assert.equal(lifted.body().item.status, 'rejected')
    assert.isFalse(lifted.body().item.blocksResend)

    const again = await propose(project, [element('worker')])
    assert.lengthOf(again.kept, 1)
  })

  test('"Propose again" on an operation that was not refused answers 409', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-again-pending@example.com')
    const { proposal } = await propose(project, [element('worker')])
    const [item] = await itemsOf(proposal)
    const answer = await client
      .post(`/proposal-items/${item.id}/propose-again`)
      .headers(json)
      .loginAs(user)
    answer.assertStatus(409)
    assert.equal(answer.body().error.code, 'not_rejected')
  })

  test('"Refuse the rest" refuses every pending operation', async ({ client, assert }) => {
    const { user, project, components } = await proposalSetup(client, 'proposals-rest@example.com')
    const { proposal } = await propose(project, paymentsBatch(components.id))
    const [create] = await itemsOf(proposal)
    ;(
      await client.post(`/proposal-items/${create.id}/accept`).headers(json).loginAs(user)
    ).assertStatus(200)

    const rest = await client
      .post(`/proposals/${proposal.id}/reject-rest`)
      .headers(json)
      .loginAs(user)
    rest.assertStatus(200)
    assert.equal(rest.body().proposal.status, 'settled')
    assert.deepEqual(
      (await itemsOf(proposal)).map((item) => [item.status, item.blocksResend]),
      [
        ['accepted', false],
        ['rejected', true],
        ['rejected', true],
      ],
    )
    const again = await client
      .post(`/proposals/${proposal.id}/reject-rest`)
      .headers(json)
      .loginAs(user)
    again.assertStatus(409)
  })

  test('editing changes the free texts only, never the fingerprint', async ({ client, assert }) => {
    const { user, project, components } = await proposalSetup(client, 'proposals-edit@example.com')
    const { proposal } = await propose(project, paymentsBatch(components.id))
    const [create, relation, box] = await itemsOf(proposal)

    const edited = await client
      .patch(`/proposal-items/${create.id}`)
      .headers(json)
      .loginAs(user)
      .json({ label: 'Payments module', description: 'Charges the cards', technology: '' })
    edited.assertStatus(200)
    assert.equal(edited.body().item.change.label, 'Payments module')
    assert.equal(edited.body().item.change.description, 'Charges the cards')
    assert.notProperty(edited.body().item.change, 'technology')
    const stored = await ArchitectureProposalItem.findOrFail(create.id)
    assert.equal(stored.fingerprintHash, create.fingerprintHash)

    const label = await client
      .patch(`/proposal-items/${relation.id}`)
      .headers(json)
      .loginAs(user)
      .json({ label: 'Refunds' })
    label.assertStatus(422)
    assert.equal(label.body().error.code, 'nothing_to_edit')
    const view = await client
      .patch(`/proposal-items/${box.id}`)
      .headers(json)
      .loginAs(user)
      .json({ technology: 'Node' })
    view.assertStatus(422)

    const technology = await client
      .patch(`/proposal-items/${relation.id}`)
      .headers(json)
      .loginAs(user)
      .json({ technology: 'HTTPS' })
    technology.assertStatus(200)
    assert.equal(technology.body().item.change.technology, 'HTTPS')

    ;(
      await client.post(`/proposal-items/${create.id}/accept`).headers(json).loginAs(user)
    ).assertStatus(200)
    const payments = await db
      .from('model_elements')
      .where('project_id', project.id)
      .where('key', 'payments')
      .first()
    assert.equal(payments.label, 'Payments module')
    assert.equal(payments.description, 'Charges the cards')
  })

  test('a new code proposal of the same branch supersedes the pending one', async ({
    client,
    assert,
  }) => {
    const { project } = await proposalSetup(client, 'proposals-supersede@example.com')
    const first = await propose(project, [element('worker')], await codeSource(project, 'main'))
    // The next map of the same lane (`codeSource` makes a new map each time).
    const second = await propose(
      project,
      [element('worker'), element('queue')],
      await codeSource(project, 'main'),
    )
    const other = await propose(project, [element('cron')], await codeSource(project, 'feature'))

    const old = await proposalRow(first.proposal.id)
    assert.equal(old.status, 'superseded')
    assert.isNotNull(old.settledAt)
    assert.deepEqual(
      (await itemsOf(old)).map((item) => item.status),
      ['stale'],
    )
    // Proposed again by the new one, not dropped as already pending.
    assert.lengthOf(second.kept, 2)
    assert.equal((await proposalRow(other.proposal.id)).status, 'pending')
    assert.equal((await proposalRow(second.proposal.id)).status, 'pending')
  })

  test("revoking the agent's token keeps the proposal and its label", async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-revoke@example.com')
    const token = await client
      .post('/account/api-tokens')
      .headers(json)
      .loginAs(user)
      .json({ name: 'Laptop agent', abilities: ['read', 'write'], expiresInDays: 30 })
    token.assertStatus(201)
    const tokenId = (token.body() as CreatedApiTokenOutput).token.id
    const { proposal } = await propose(project, [element('worker')], {
      origin: 'agent',
      apiTokenId: tokenId,
      agentLabel: 'Laptop agent',
    })

    ;(
      await client.delete(`/account/api-tokens/${tokenId}`).headers(json).loginAs(user)
    ).assertStatus(204)
    const kept = await proposalRow(proposal.id)
    assert.isNull(kept.apiTokenId)
    assert.equal(kept.agentLabel, 'Laptop agent')
    const shown = await client.get(`/proposals/${proposal.id}`).headers(json).loginAs(user)
    shown.assertStatus(200)
    assert.equal(shown.body().proposal.agentLabel, 'Laptop agent')
    assert.isFalse(shown.body().proposal.tokenActive)
  })

  test('the project webhooks are told when a proposal is stored and when it settles', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-webhooks@example.com')
    const { endpoint } = await createTestWebhook(project, {
      events: ['proposal.created', 'proposal.settled'],
    })
    const { proposal } = await propose(project, [element('worker')], undefined, 'Quorvexa plan')
    const [item] = await itemsOf(proposal)
    ;(
      await client.post(`/proposal-items/${item.id}/accept`).headers(json).loginAs(user)
    ).assertStatus(200)

    const deliveries = await WebhookDelivery.query()
      .where('webhookEndpointId', endpoint.id)
      .orderBy('id', 'asc')
    assert.deepEqual(
      deliveries.map((delivery) => delivery.event),
      ['proposal.created', 'proposal.settled'],
    )
    const [created, settled] = deliveries.map((delivery) => JSON.parse(delivery.body))
    assert.deepEqual(created.proposal, {
      id: proposal.id,
      origin: 'agent',
      status: 'pending',
      counts: { pending: 1, accepted: 0, rejected: 0, stale: 0, failed: 0 },
    })
    assert.equal(settled.proposal.status, 'settled')
    assert.equal(settled.proposal.counts.accepted, 1)
    assert.match(
      created.url,
      new RegExp(`/projects/${project.id}\\?tab=model&proposal=${proposal.id}$`),
    )
    for (const delivery of deliveries) {
      assert.notInclude(delivery.body, 'Quorvexa')
      assert.notInclude(delivery.body, 'Claude')
      assert.notInclude(delivery.body, 'WORKER')
    }
    assert.lengthOf(dispatched.sent, 2)
  })

  test('nothing in the model reads a pending proposal', async ({ client, assert }) => {
    const { user, project, components } = await proposalSetup(
      client,
      'proposals-unread@example.com',
    )
    const before = await client.get(`/projects/${project.id}/model`).headers(json).loginAs(user)
    await propose(project, paymentsBatch(components.id))
    const after = await client.get(`/projects/${project.id}/model`).headers(json).loginAs(user)
    assert.deepEqual(after.body(), before.body())
  })
})
