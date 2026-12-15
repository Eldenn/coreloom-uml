import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import type { CreatedApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'
import Decision from '#app/decisions/models/decision'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import DeliverWebhookJob from '#app/jobs/deliver-webhook_job'
import { McpTool } from '#app/mcp/constants/mcp'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import {
  WEBHOOK_ACCOUNT_BUSY,
  WEBHOOK_ACCOUNT_LOCK_SPACE,
  WEBHOOK_DELIVERY,
  WEBHOOK_LIMITS,
  WebhookEvent,
} from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'
import {
  emitWebhookEvent,
  sendPing,
  storeEventDeliveries,
} from '#app/webhooks/services/webhook-events'
import WebhookResolver from '#app/webhooks/services/webhook-resolver'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { createTestWebhook, FakeWebhookResolver, stubDispatch } from '#tests/helpers/webhooks'

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 0, rules: [] }

/** An account with design records, the MCP server and (unless told otherwise) webhooks on. */
async function setup(email: string, webhooks = true) {
  const user = await User.create({ email, password: 'a-very-strong-passphrase' })
  await updateFlag(FeatureFlagKey.DesignRecords, ON, user)
  await updateFlag(FeatureFlagKey.McpServer, ON, user)
  await updateFlag(FeatureFlagKey.ArchitectureAgents, webhooks ? ON : OFF, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  return { user, project }
}

async function writeToken(client: Client, user: User) {
  const response = await client
    .post('/account/api-tokens')
    .headers(json)
    .loginAs(user)
    .json({ name: 'Agent', abilities: ['read', 'write'], expiresInDays: 30 })
  response.assertStatus(201)
  return (response.body() as CreatedApiTokenOutput).secret
}

async function propose(client: Client, token: string, projectId: number) {
  const response = await client
    .post('/mcp')
    .header('accept', 'application/json, text/event-stream')
    .header('authorization', `Bearer ${token}`)
    .json({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: McpTool.ProposeDecision,
        arguments: {
          projectId,
          title: 'Quorvexa: how are mails sent now?',
          context: 'Private context of the owner.',
          options: [{ name: 'Queue' }, { name: 'Direct call' }],
          chosen: 'Direct call',
        },
      },
    })
  response.assertStatus(200)
  const result = response.body().result as { content: { text: string }[]; isError?: true }
  if (result.isError) throw new Error(result.content[0]?.text)
  return Decision.findOrFail(JSON.parse(result.content[0].text).id)
}

/** The deliveries of an endpoint, oldest first, with their parsed body. */
async function deliveriesOf(endpoint: WebhookEndpoint) {
  const rows = await WebhookDelivery.query()
    .where('webhookEndpointId', endpoint.id)
    .orderBy('id', 'asc')
  return rows.map((row) => ({ row, body: JSON.parse(row.body) }))
}

/** `count` deliveries of `endpoint` in `status`, last changed `minutesAgo` ago, in one insert. */
async function seedDeliveries(
  endpoint: WebhookEndpoint,
  count: number,
  status: 'queued' | 'retrying' | 'failed',
  minutesAgo = 0,
) {
  const at = new Date(Date.now() - minutesAgo * 60_000)
  await db.table('webhook_deliveries').multiInsert(
    Array.from({ length: count }, () => ({
      webhook_endpoint_id: endpoint.id,
      uuid: randomUUID(),
      event: 'decision.proposed',
      body: '{}',
      status,
      failure: status === 'failed' ? 'http_status' : null,
      attempts: 0,
      created_at: at,
      updated_at: at,
    })),
  )
}

test.group('Webhooks - decision events', (group) => {
  let dispatched: ReturnType<typeof stubDispatch>
  /*
   * Two queries at once on one connection (`preload` of several relations inside a transaction,
   * the whole test inside the global one) make pg warn. Node prints a deprecation once per
   * process, so this catches it when this file runs first or alone, as the QA ran it.
   */
  const overlaps: string[] = []
  const onWarning = (warning: Error) => {
    if (warning.message.includes('already executing a query')) overlaps.push(warning.message)
  }
  group.setup(() => {
    process.on('warning', onWarning)
    return () => {
      process.off('warning', onWarning)
    }
  })
  group.each.teardown(({ context }) => {
    const seen = overlaps.splice(0)
    context.assert.deepEqual(seen, [], 'no two queries at once on one connection')
  })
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

  test("an agent's proposal tells the active endpoints that subscribed to it, ids only", async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('ev-proposed@example.com')
    const subscribed = await createTestWebhook(project, { events: ['decision.proposed'] })
    const other = await createTestWebhook(project, { events: ['decision.reviewed'] })
    const disabled = await createTestWebhook(project, { events: ['decision.proposed'] })
    await WebhookEndpoint.query().where('id', disabled.endpoint.id).update({ active: false })
    const token = await writeToken(client, user)

    const decision = await propose(client, token, project.id)

    const [delivery, ...more] = await deliveriesOf(subscribed.endpoint)
    assert.lengthOf(more, 0)
    assert.lengthOf(await deliveriesOf(other.endpoint), 0)
    assert.lengthOf(await deliveriesOf(disabled.endpoint), 0)
    assert.equal(delivery.row.event, 'decision.proposed')
    assert.deepEqual(delivery.body.decision, {
      id: decision.id,
      origin: 'agent',
      status: 'proposed',
    })
    assert.deepEqual(delivery.body.project, { id: project.id })
    assert.match(delivery.body.url, new RegExp(`/projects/${project.id}\\?tab=design$`))
    assert.notInclude(delivery.row.body, 'Quorvexa')
    assert.notInclude(delivery.row.body, 'Private')
    assert.notInclude(delivery.row.body, 'Shop')
    assert.deepEqual(dispatched.sent, [{ deliveryId: delivery.row.id, send: 1 }])
  })

  test('nothing is emitted while the flag is off for the owner', async ({ client, assert }) => {
    const { user, project } = await setup('ev-off@example.com', false)
    const { endpoint } = await createTestWebhook(project)
    const token = await writeToken(client, user)

    const decision = await propose(client, token, project.id)
    ;(
      await client
        .patch(`/decisions/${decision.id}`)
        .headers(json)
        .loginAs(user)
        .json({ origin: 'owner' })
    ).assertStatus(200)

    assert.lengthOf(await deliveriesOf(endpoint), 0)
    assert.lengthOf(dispatched.sent, 0)
  })

  test("keeping an agent's proposal sends decision.reviewed with outcome kept", async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('ev-kept@example.com')
    const { endpoint } = await createTestWebhook(project, { events: ['decision.reviewed'] })
    const token = await writeToken(client, user)
    const decision = await propose(client, token, project.id)

    const kept = await client
      .patch(`/decisions/${decision.id}`)
      .headers(json)
      .loginAs(user)
      .json({ origin: 'owner', status: 'accepted' })
    kept.assertStatus(200)
    // Edited again by its owner: no second event.
    ;(
      await client
        .patch(`/decisions/${decision.id}`)
        .headers(json)
        .loginAs(user)
        .json({ title: 'Edited' })
    ).assertStatus(200)

    const deliveries = await deliveriesOf(endpoint)
    assert.lengthOf(deliveries, 1)
    assert.equal(deliveries[0].row.event, 'decision.reviewed')
    assert.deepEqual(deliveries[0].body.decision, {
      id: decision.id,
      origin: 'owner',
      status: 'accepted',
      outcome: 'kept',
    })
  })

  test("deleting an agent's proposal sends decision.reviewed with outcome dismissed", async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('ev-dismissed@example.com')
    const { endpoint } = await createTestWebhook(project, { events: ['decision.reviewed'] })
    const token = await writeToken(client, user)
    const decision = await propose(client, token, project.id)
    const own = await client
      .post(`/projects/${project.id}/decisions`)
      .headers(json)
      .loginAs(user)
      .json({ title: 'Owner decision', options: [{ name: 'A' }] })
    own.assertStatus(201)

    ;(await client.delete(`/decisions/${decision.id}`).headers(json).loginAs(user)).assertStatus(
      204,
    )
    // The owner's own decision deleted: not a review, nothing sent.
    ;(
      await client.delete(`/decisions/${own.body().decision.id}`).headers(json).loginAs(user)
    ).assertStatus(204)

    const deliveries = await deliveriesOf(endpoint)
    assert.lengthOf(deliveries, 1)
    assert.deepEqual(deliveries[0].body.decision, {
      id: decision.id,
      origin: 'agent',
      status: 'proposed',
      outcome: 'dismissed',
    })
  })

  test('a queue that cannot take the delivery never fails the caller', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('ev-queue-down@example.com')
    const { endpoint } = await createTestWebhook(project, { events: ['decision.reviewed'] })
    const token = await writeToken(client, user)
    const decision = await propose(client, token, project.id)
    dispatched.restore()
    dispatched = stubDispatch(DeliverWebhookJob, { fail: true })

    const kept = await client
      .patch(`/decisions/${decision.id}`)
      .headers(json)
      .loginAs(user)
      .json({ origin: 'owner' })

    kept.assertStatus(200)
    const [delivery] = await deliveriesOf(endpoint)
    assert.include(delivery.row.toJSON(), { status: 'failed', failure: 'queue_unavailable' })
  })

  test('a queue that never answers holds the caller once, for queueTimeoutMs at most', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('ev-queue-hangs@example.com')
    const first = await createTestWebhook(project, { events: ['decision.reviewed'] })
    const second = await createTestWebhook(project, { events: ['decision.reviewed'] })
    const token = await writeToken(client, user)
    const decision = await propose(client, token, project.id)
    dispatched.restore()
    dispatched = stubDispatch(DeliverWebhookJob, { hang: true })

    const started = Date.now()
    const kept = await client
      .patch(`/decisions/${decision.id}`)
      .headers(json)
      .loginAs(user)
      .json({ origin: 'owner' })
    const took = Date.now() - started

    kept.assertStatus(200)
    // One wait for the first delivery; the second is not tried once the queue failed.
    assert.isAtLeast(took, WEBHOOK_DELIVERY.queueTimeoutMs)
    assert.isBelow(took, 2 * WEBHOOK_DELIVERY.queueTimeoutMs)
    for (const endpoint of [first.endpoint, second.endpoint]) {
      const [delivery, ...more] = await deliveriesOf(endpoint)
      assert.lengthOf(more, 0)
      assert.include(delivery.row.toJSON(), { status: 'failed', failure: 'queue_unavailable' })
    }
  })

  test("an account's events past its deliveries in flight are stored account_busy, unqueued", async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('ev-account-busy@example.com')
    // The cap is the account's: deliveries of another project of the same owner count.
    const elsewhere = await Project.create({ userId: user.id, name: 'Other', description: null })
    const { endpoint: loaded } = await createTestWebhook(elsewhere)
    await seedDeliveries(loaded, WEBHOOK_LIMITS.inFlightPerAccount - 1, 'retrying')
    // Neither settled deliveries nor ones that have not moved for long (their job lost) count.
    await seedDeliveries(loaded, 3, 'failed')
    await seedDeliveries(loaded, 3, 'queued', WEBHOOK_DELIVERY.inFlightMaxMinutes + 1)
    // Another account at its cap changes nothing for this one.
    const stranger = await setup('ev-account-busy-other@example.com')
    const { endpoint: strangers } = await createTestWebhook(stranger.project)
    await seedDeliveries(strangers, WEBHOOK_LIMITS.inFlightPerAccount, 'queued')
    const first = await createTestWebhook(project, { events: ['decision.proposed'] })
    const second = await createTestWebhook(project, { events: ['decision.proposed'] })
    const token = await writeToken(client, user)

    await propose(client, token, project.id)

    const [queued, ...moreQueued] = await deliveriesOf(first.endpoint)
    assert.lengthOf(moreQueued, 0)
    assert.include(queued.row.toJSON(), { status: 'queued', failure: null })
    const [refused, ...moreRefused] = await deliveriesOf(second.endpoint)
    assert.lengthOf(moreRefused, 0)
    assert.include(refused.row.toJSON(), {
      status: 'failed',
      failure: 'account_busy',
      attempts: 0,
    })
    assert.equal(refused.body.event, 'decision.proposed')
    assert.deepEqual(dispatched.sent, [{ deliveryId: queued.row.id, send: 1 }])
    assert.equal(refused.row.sends, 0)
    // Says nothing of the endpoint: not counted against it.
    await second.endpoint.refresh()
    assert.equal(second.endpoint.consecutiveFailures, 0)
    assert.isTrue(second.endpoint.active)

    // Test and Resend count in the same cap: refused while the account is full.
    const base = `/projects/${project.id}/webhooks/${second.endpoint.id}`
    const resend = () =>
      client.post(`${base}/deliveries/${refused.row.id}/resend`).headers(json).loginAs(user)
    const full = await resend()
    full.assertStatus(409)
    assert.deepEqual(full.body(), WEBHOOK_ACCOUNT_BUSY)
    const pinged = await client.post(`${base}/ping`).headers(json).loginAs(user)
    pinged.assertStatus(409)
    assert.deepEqual(pinged.body(), WEBHOOK_ACCOUNT_BUSY)
    assert.lengthOf(dispatched.sent, 1)
    assert.lengthOf(await deliveriesOf(second.endpoint), 1)

    // Once one of them ended, the owner can resend it: its first send.
    await WebhookDelivery.query().where('id', queued.row.id).update({ status: 'delivered' })
    const resent = await resend()
    resent.assertStatus(202)
    assert.include(resent.body().delivery, { id: refused.row.id, status: 'queued', failure: null })
    assert.deepEqual(dispatched.sent.at(-1), { deliveryId: refused.row.id, send: 1 })
  })

  test('an event waits while a write of the same account holds its turn', async ({ assert }) => {
    const { user, project } = await setup('ev-account-lock@example.com')
    const { endpoint } = await createTestWebhook(project, { events: ['decision.reviewed'] })
    /*
     * Holds the account's lock in a transaction, as another event, Test or Resend of the account
     * in flight would. Inside the global transaction both share one connection, so what makes the
     * event wait here is knex running sibling transactions in turn (as in the specs of the
     * architecture lock); the next group checks the lock itself, on connections of their own.
     */
    const holder = await db.transaction()
    await holder.rawQuery('select pg_advisory_xact_lock(?, ?)', [
      WEBHOOK_ACCOUNT_LOCK_SPACE,
      user.id,
    ])

    let settled = false
    const emitted = emitWebhookEvent(WebhookEvent.DecisionReviewed, project, {
      decision: { id: 1, origin: 'owner', status: 'proposed', outcome: 'kept' },
    }).then((queued) => {
      settled = true
      return queued
    })
    await sleep(300)
    assert.isFalse(settled)
    assert.lengthOf(await deliveriesOf(endpoint), 0)

    // The holder filled the account before letting go: the event counts what it left.
    await seedDeliveries(endpoint, WEBHOOK_LIMITS.inFlightPerAccount, 'queued')
    await holder.commit()
    assert.equal(await emitted, 0)
    const rows = await deliveriesOf(endpoint)
    assert.include(rows.at(-1)?.row.toJSON(), { status: 'failed', failure: 'account_busy' })
    assert.lengthOf(dispatched.sent, 0)
  })
})

/*
 * Real concurrency needs connections of their own: inside the global transaction every query
 * shares one connection, where knex runs sibling transactions in turn whatever the lock. This
 * group commits its rows, so it removes them itself (the account, and everything of it with it).
 * It stores deliveries through `storeEventDeliveries` (what `emitWebhookEvent` does once the
 * flag allowed it) so that no flag state of the instance is written outside a transaction.
 */
test.group('Webhooks - account cap under concurrent writes', (group) => {
  let dispatched: ReturnType<typeof stubDispatch>
  const emails: string[] = []
  group.each.setup(() => {
    dispatched = stubDispatch(DeliverWebhookJob)
    return async () => {
      dispatched.restore()
      await User.query().whereIn('email', emails.splice(0)).delete()
    }
  })

  test('events and a ping of one account at once never pass its cap together', async ({
    assert,
  }) => {
    const email = `ev-concurrent-${randomUUID()}@example.com`
    emails.push(email)
    const user = await User.create({ email, password: 'a-very-strong-passphrase' })
    const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
    const events = (await createTestWebhook(project)).endpoint
    const pinged = (await createTestWebhook(project)).endpoint
    // Two places left.
    await seedDeliveries(events, WEBHOOK_LIMITS.inFlightPerAccount - 2, 'retrying')

    const writes = 8
    const answers = await Promise.all([
      ...Array.from({ length: writes }, (_, index) =>
        storeEventDeliveries(user.id, [events], WebhookEvent.DecisionProposed, {
          decision: { id: index + 1, origin: 'agent', status: 'proposed' },
        }),
      ),
      sendPing(pinged),
    ])

    const inFlight = await WebhookDelivery.query()
      .whereIn('webhookEndpointId', [events.id, pinged.id])
      .whereIn('status', ['queued', 'retrying'])
    assert.lengthOf(inFlight, WEBHOOK_LIMITS.inFlightPerAccount)
    const stored = answers.slice(0, writes).flat() as WebhookDelivery[]
    const busy = stored.filter((delivery) => delivery.failure === 'account_busy')
    const ping = answers[writes]
    // Whichever came first: two of the nine writes got a place, the others were refused.
    const pingQueued = typeof ping !== 'string' && !Array.isArray(ping)
    assert.lengthOf(busy, writes - (pingQueued ? 1 : 2))
    if (!pingQueued) assert.equal(ping, 'account_busy')
  })
})
