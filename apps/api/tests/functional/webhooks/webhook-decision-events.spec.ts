import { randomUUID } from 'node:crypto'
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
import { WEBHOOK_DELIVERY, WEBHOOK_LIMITS } from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'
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
    assert.deepEqual(dispatched.sent, [{ deliveryId: delivery.row.id }])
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
    assert.deepEqual(dispatched.sent, [{ deliveryId: queued.row.id }])
    // Says nothing of the endpoint: not counted against it.
    await second.endpoint.refresh()
    assert.equal(second.endpoint.consecutiveFailures, 0)
    assert.isTrue(second.endpoint.active)

    // The owner can resend it.
    const resent = await client
      .post(
        `/projects/${project.id}/webhooks/${second.endpoint.id}/deliveries/${refused.row.id}/resend`,
      )
      .headers(json)
      .loginAs(user)
    resent.assertStatus(202)
    assert.include(resent.body().delivery, { id: refused.row.id, status: 'queued', failure: null })
    assert.deepEqual(dispatched.sent.at(-1), { deliveryId: refused.row.id })
  })
})
