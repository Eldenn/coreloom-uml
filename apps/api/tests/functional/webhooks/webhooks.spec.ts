import { randomUUID } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { DateTime } from 'luxon'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import DeliverWebhookJob from '#app/jobs/deliver-webhook_job'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import {
  WEBHOOK_BUSY,
  WEBHOOK_DELIVERY,
  WEBHOOK_DELIVERY_IN_PROGRESS,
  WEBHOOK_LIMITS,
  WEBHOOK_TESTS_PER_MINUTE,
  WEBHOOK_WRITES_PER_MINUTE,
  WebhookUrlRefusalReason,
} from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'
import WebhookResolver from '#app/webhooks/services/webhook-resolver'
import env from '#start/env'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { createTestWebhook, FakeWebhookResolver, stubDispatch } from '#tests/helpers/webhooks'

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const URL_OK = 'https://hooks.example.com/coreloom?team=7'

/** An account with the flag on (unless told otherwise) and a project. */
async function setup(email: string, enabled = true) {
  const user = await User.create({ email, password: 'a-very-strong-passphrase' })
  if (enabled) await updateFlag(FeatureFlagKey.ArchitectureAgents, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  return { user, project }
}

function create(client: Client, user: User, projectId: number, body: object = {}) {
  return client
    .post(`/projects/${projectId}/webhooks`)
    .headers(json)
    .loginAs(user)
    .json({ url: URL_OK, events: ['decision.proposed'], ...body })
}

const endpointsOf = async (projectId: number) =>
  (await WebhookEndpoint.query().where('projectId', projectId)).length
const deliveriesOf = async (endpointId: number) =>
  (await WebhookDelivery.query().where('webhookEndpointId', endpointId)).length
/** Marks every delivery of the endpoint delivered, as the job would have. */
const settleDeliveries = (endpointId: number) =>
  WebhookDelivery.query().where('webhookEndpointId', endpointId).update({ status: 'delivered' })

test.group('Webhooks - routes', (group) => {
  let dispatched: ReturnType<typeof stubDispatch>
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    app.container.swap(
      WebhookResolver,
      () =>
        new FakeWebhookResolver({
          'hooks.example.com': ['93.184.216.34'],
          'private.example.com': ['93.184.216.34', '10.1.2.3'],
          'mapped.example.com': ['::ffff:192.168.0.1'],
        }),
    )
    dispatched = stubDispatch(DeliverWebhookJob)
    return () => {
      app.container.restore(WebhookResolver)
      dispatched.restore()
    }
  })

  test('answers 404 on every route while the flag is off', async ({ client }) => {
    const { user, project } = await setup('wh-off@example.com', false)
    const { endpoint } = await createTestWebhook(project)
    const base = `/projects/${project.id}/webhooks`

    ;(await client.get(base).headers(json).loginAs(user)).assertStatus(404)
    ;(await create(client, user, project.id)).assertStatus(404)
    ;(
      await client.patch(`${base}/${endpoint.id}`).headers(json).loginAs(user).json({})
    ).assertStatus(404)
    ;(await client.post(`${base}/${endpoint.id}/secret`).headers(json).loginAs(user)).assertStatus(
      404,
    )
    ;(await client.post(`${base}/${endpoint.id}/ping`).headers(json).loginAs(user)).assertStatus(
      404,
    )
    ;(
      await client.get(`${base}/${endpoint.id}/deliveries`).headers(json).loginAs(user)
    ).assertStatus(404)
    ;(await client.delete(`${base}/${endpoint.id}`).headers(json).loginAs(user)).assertStatus(404)
  })

  test("answers 404 for another account's project and another project's webhook", async ({
    client,
  }) => {
    const owner = await setup('wh-owner@example.com')
    const other = await setup('wh-other@example.com')
    const { endpoint } = await createTestWebhook(owner.project)
    const foreign = `/projects/${owner.project.id}/webhooks`

    ;(await client.get(foreign).headers(json).loginAs(other.user)).assertStatus(404)
    ;(await create(client, other.user, owner.project.id)).assertStatus(404)
    ;(
      await client.delete(`${foreign}/${endpoint.id}`).headers(json).loginAs(other.user)
    ).assertStatus(404)
    // The other account's own project, with this webhook's id.
    const mixed = `/projects/${other.project.id}/webhooks/${endpoint.id}`
    ;(
      await client.patch(mixed).headers(json).loginAs(other.user).json({ active: false })
    ).assertStatus(404)
    ;(await client.post(`${mixed}/ping`).headers(json).loginAs(other.user)).assertStatus(404)
    // Without a session: 401.
    ;(await client.get(foreign).headers(json)).assertStatus(401)
  })

  test('creates a webhook and answers its secret this once', async ({ client, assert }) => {
    const { user, project } = await setup('wh-create@example.com')

    const created = await create(client, user, project.id, {
      events: ['decision.proposed', 'decision.reviewed'],
    })

    created.assertStatus(201)
    const { webhook, secret } = created.body()
    assert.match(secret, /^whsec_[A-Za-z0-9_-]{43}$/)
    assert.deepEqual(Object.keys(webhook).sort(), [
      'active',
      'consecutiveFailures',
      'createdAt',
      'disabledAt',
      'events',
      'id',
      'url',
    ])
    assert.include(webhook, { url: URL_OK, active: true, consecutiveFailures: 0, disabledAt: null })
    assert.deepEqual(webhook.events, ['decision.proposed', 'decision.reviewed'])
    // Stored sealed, never in clear.
    const row = await db.from('webhook_endpoints').where('id', webhook.id).firstOrFail()
    assert.notInclude(JSON.stringify(row), secret)
    assert.equal(row.user_id, user.id)
  })

  test('no answer but the creation and the regeneration holds the secret', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('wh-secret@example.com')
    const created = await create(client, user, project.id)
    const { webhook, secret } = created.body()
    const base = `/projects/${project.id}/webhooks`

    const listed = await client.get(base).headers(json).loginAs(user)
    const patched = await client
      .patch(`${base}/${webhook.id}`)
      .headers(json)
      .loginAs(user)
      .json({ events: ['decision.reviewed'] })
    const pinged = await client.post(`${base}/${webhook.id}/ping`).headers(json).loginAs(user)
    const deliveries = await client
      .get(`${base}/${webhook.id}/deliveries`)
      .headers(json)
      .loginAs(user)

    for (const answer of [listed, patched, pinged, deliveries]) {
      assert.isBelow(answer.status(), 300)
      const text = JSON.stringify(answer.body())
      assert.notInclude(text, secret)
      assert.notInclude(text, 'whsec_')
      assert.notInclude(text, '"secret"')
    }
    assert.lengthOf(listed.body().data, 1)
    assert.deepEqual(patched.body().webhook.events, ['decision.reviewed'])

    const regenerated = await client
      .post(`${base}/${webhook.id}/secret`)
      .headers(json)
      .loginAs(user)
    regenerated.assertStatus(200)
    assert.match(regenerated.body().secret, /^whsec_/)
    assert.notEqual(regenerated.body().secret, secret)
    assert.equal(regenerated.body().webhook.id, webhook.id)
  })

  test('refuses a sixth webhook in a project', async ({ client, assert }) => {
    const { user, project } = await setup('wh-full@example.com')
    for (let index = 0; index < WEBHOOK_LIMITS.perProject; index++) {
      ;(await create(client, user, project.id)).assertStatus(201)
    }

    const sixth = await create(client, user, project.id)

    sixth.assertStatus(409)
    assert.equal(await endpointsOf(project.id), WEBHOOK_LIMITS.perProject)
  })

  test('refuses a URL a webhook may not call, saying why without echoing it', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('wh-url@example.com')
    const refused: [string, string][] = [
      ['ftp://hooks.example.com/x', WebhookUrlRefusalReason.InvalidUrl],
      ['/relative', WebhookUrlRefusalReason.InvalidUrl],
      ['https://user:pw@hooks.example.com/x', WebhookUrlRefusalReason.InvalidUrl],
      ['https://hooks.example.com/x#top', WebhookUrlRefusalReason.InvalidUrl],
      ['https://private.example.com/x', WebhookUrlRefusalReason.AddressRefused],
      ['https://mapped.example.com/x', WebhookUrlRefusalReason.AddressRefused],
      ['http://127.0.0.1:3333/x', WebhookUrlRefusalReason.AddressRefused],
      ['https://[::1]/x', WebhookUrlRefusalReason.AddressRefused],
      ['https://169.254.169.254/latest/meta-data', WebhookUrlRefusalReason.AddressRefused],
      ['https://localhost/x', WebhookUrlRefusalReason.AddressRefused],
      ['https://nowhere.example.com/x', WebhookUrlRefusalReason.AddressRefused],
    ]
    for (const [url, reason] of refused) {
      const answer = await create(client, user, project.id, { url })
      answer.assertStatus(422)
      assert.equal(answer.body().error.reason, reason, url)
      assert.equal(answer.body().error.field, 'url')
      assert.notInclude(JSON.stringify(answer.body()), url, url)
    }
    const tooLong = await create(client, user, project.id, {
      url: `https://hooks.example.com/${'a'.repeat(WEBHOOK_LIMITS.urlMaxLength)}`,
    })
    tooLong.assertStatus(422)
    const noEvent = await create(client, user, project.id, { events: [] })
    noEvent.assertStatus(422)
    const ping = await create(client, user, project.id, { events: ['ping'] })
    ping.assertStatus(422)
    assert.equal(await endpointsOf(project.id), 0)
  })

  test('a name that does not resolve and a private one get the same answer', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('wh-oracle@example.com')
    const unknown = await create(client, user, project.id, { url: 'https://nowhere.example.com/' })
    const internal = await create(client, user, project.id, { url: 'https://private.example.com/' })
    unknown.assertStatus(422)
    internal.assertStatus(422)
    assert.deepEqual(unknown.body(), internal.body())
  })

  test('a URL change is checked like a new one', async ({ client, assert }) => {
    const { user, project } = await setup('wh-url-change@example.com')
    // A change of URL is checked the same way.
    const { endpoint } = await createTestWebhook(project)
    const patched = await client
      .patch(`/projects/${project.id}/webhooks/${endpoint.id}`)
      .headers(json)
      .loginAs(user)
      .json({ url: 'https://private.example.com/x' })
    patched.assertStatus(422)
    await endpoint.refresh()
    assert.equal(endpoint.url, 'https://hooks.example.com/coreloom')
  })

  test('re-enabling a disabled webhook sets its failure counter back to 0', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('wh-enable@example.com')
    const { endpoint } = await createTestWebhook(project)
    const path = `/projects/${project.id}/webhooks/${endpoint.id}`

    const disabled = await client.patch(path).headers(json).loginAs(user).json({ active: false })
    disabled.assertStatus(200)
    assert.isFalse(disabled.body().webhook.active)
    assert.isString(disabled.body().webhook.disabledAt)
    await WebhookEndpoint.query().where('id', endpoint.id).update({ consecutiveFailures: 20 })

    const enabled = await client.patch(path).headers(json).loginAs(user).json({ active: true })

    enabled.assertStatus(200)
    assert.include(enabled.body().webhook, {
      active: true,
      consecutiveFailures: 0,
      disabledAt: null,
    })
  })

  test('a ping queues one delivery whose job data holds its id only', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('wh-ping@example.com')
    const { endpoint } = await createTestWebhook(project, { events: ['decision.reviewed'] })

    const answer = await client
      .post(`/projects/${project.id}/webhooks/${endpoint.id}/ping`)
      .headers(json)
      .loginAs(user)

    answer.assertStatus(202)
    const delivery = await WebhookDelivery.findOrFail(answer.body().delivery.id)
    assert.include(answer.body().delivery, {
      uuid: delivery.uuid,
      event: 'ping',
      status: 'queued',
      attempts: 0,
    })
    assert.notProperty(answer.body().delivery, 'body')
    assert.deepEqual(dispatched.sent, [{ deliveryId: delivery.id, send: 1 }])
    // A ping is attempted once: the owner can send another. Each send is its own job.
    assert.deepEqual(dispatched.options, [
      { attempts: 1, jobId: `webhook-delivery-${delivery.id}-1` },
    ])
    const body = JSON.parse(delivery.body)
    assert.deepEqual(body, {
      id: delivery.uuid,
      event: 'ping',
      createdAt: body.createdAt,
      project: { id: project.id },
      url: `${env.get('FRONTEND_URL').replace(/\/+$/, '')}/projects/${project.id}`,
    })
  })

  test('a ping to a disabled webhook is refused', async ({ client, assert }) => {
    const { user, project } = await setup('wh-ping-off@example.com')
    const { endpoint } = await createTestWebhook(project)
    await WebhookEndpoint.query().where('id', endpoint.id).update({ active: false })

    const answer = await client
      .post(`/projects/${project.id}/webhooks/${endpoint.id}/ping`)
      .headers(json)
      .loginAs(user)

    answer.assertStatus(409)
    assert.equal(await deliveriesOf(endpoint.id), 0)
    assert.lengthOf(dispatched.sent, 0)
  })

  test('a delivery the queue cannot take is failed for the owner to resend', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('wh-queue-down@example.com')
    const { endpoint } = await createTestWebhook(project)
    dispatched.restore()
    dispatched = stubDispatch(DeliverWebhookJob, { fail: true })

    const answer = await client
      .post(`/projects/${project.id}/webhooks/${endpoint.id}/ping`)
      .headers(json)
      .loginAs(user)

    answer.assertStatus(202)
    assert.include(answer.body().delivery, { status: 'failed', failure: 'queue_unavailable' })
  })

  test('pings and resends are throttled per account', async ({ client }) => {
    const { user, project } = await setup('wh-throttle@example.com')
    const { endpoint } = await createTestWebhook(project)
    const path = `/projects/${project.id}/webhooks/${endpoint.id}/ping`
    for (let index = 0; index < WEBHOOK_TESTS_PER_MINUTE; index++) {
      ;(await client.post(path).headers(json).loginAs(user)).assertStatus(202)
      await settleDeliveries(endpoint.id)
    }
    ;(await client.post(path).headers(json).loginAs(user)).assertStatus(429)
  })

  test('creations, changes and secret regenerations are throttled per account', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('wh-write-throttle@example.com')
    const { endpoint } = await createTestWebhook(project)
    const path = `/projects/${project.id}/webhooks/${endpoint.id}`
    const requests = [
      () => create(client, user, project.id),
      () => client.patch(path).headers(json).loginAs(user).json({ url: URL_OK }),
      () => client.post(`${path}/secret`).headers(json).loginAs(user),
    ]
    for (let index = 0; index < WEBHOOK_WRITES_PER_MINUTE; index++) {
      const answer = await requests[index % requests.length]()
      assert.notEqual(answer.status(), 429, `request ${index + 1}`)
    }
    for (const request of requests) (await request()).assertStatus(429)
  })

  test('a ping or a resend waits while a delivery of the webhook is being attempted', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('wh-busy@example.com')
    const { endpoint } = await createTestWebhook(project)
    const path = `/projects/${project.id}/webhooks/${endpoint.id}`
    const first = await client.post(`${path}/ping`).headers(json).loginAs(user)
    first.assertStatus(202)
    const failed = await WebhookDelivery.create({
      webhookEndpointId: endpoint.id,
      uuid: randomUUID(),
      event: 'decision.proposed',
      body: '{}',
      status: 'failed',
      failure: 'http_status',
      attempts: 6,
      lastStatusCode: 500,
      durationMs: 12,
    })

    // The ping is still queued: neither another ping nor a resend.
    const second = await client.post(`${path}/ping`).headers(json).loginAs(user)
    second.assertStatus(409)
    assert.deepEqual(second.body(), WEBHOOK_BUSY)
    const resent = await client
      .post(`${path}/deliveries/${failed.id}/resend`)
      .headers(json)
      .loginAs(user)
    resent.assertStatus(409)
    assert.deepEqual(resent.body(), WEBHOOK_BUSY)
    await WebhookDelivery.query()
      .where('id', first.body().delivery.id)
      .update({ status: 'retrying' })
    ;(await client.post(`${path}/ping`).headers(json).loginAs(user)).assertStatus(409)
    assert.lengthOf(dispatched.sent, 1)

    // A delivery that has not moved for long (its job lost) no longer blocks.
    await WebhookDelivery.query()
      .where('id', first.body().delivery.id)
      .update({
        updatedAt: DateTime.now()
          .minus({ minutes: WEBHOOK_DELIVERY.inFlightMaxMinutes + 1 })
          .toSQL(),
      })
    ;(await client.post(`${path}/ping`).headers(json).loginAs(user)).assertStatus(202)
  })

  test('lists deliveries newest first, paginated, without their body', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('wh-log@example.com')
    const { endpoint } = await createTestWebhook(project)
    const path = `/projects/${project.id}/webhooks/${endpoint.id}`
    for (let index = 0; index < 3; index++) {
      ;(await client.post(`${path}/ping`).headers(json).loginAs(user)).assertStatus(202)
      await settleDeliveries(endpoint.id)
    }

    const page = await client
      .get(`${path}/deliveries`)
      .qs({ perPage: 2 })
      .headers(json)
      .loginAs(user)

    page.assertStatus(200)
    const { data, meta } = page.body()
    assert.deepEqual(meta, { page: 1, perPage: 2, total: 3, lastPage: 2 })
    assert.isAbove(data[0].id, data[1].id)
    assert.notProperty(data[0], 'body')
  })

  test('resends the same delivery, refused while disabled or still being attempted', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('wh-resend@example.com')
    const { endpoint } = await createTestWebhook(project)
    const path = `/projects/${project.id}/webhooks/${endpoint.id}`
    const pinged = await client.post(`${path}/ping`).headers(json).loginAs(user)
    const delivery = await WebhookDelivery.findOrFail(pinged.body().delivery.id)
    const resend = () =>
      client.post(`${path}/deliveries/${delivery.id}/resend`).headers(json).loginAs(user)

    // Still queued: not yet.
    const early = await resend()
    early.assertStatus(409)
    assert.deepEqual(early.body(), WEBHOOK_DELIVERY_IN_PROGRESS)
    assert.lengthOf(dispatched.sent, 1)

    // Still queued, but it has not moved for long (its job lost with Redis): it can be resent.
    await WebhookDelivery.query()
      .where('id', delivery.id)
      .update({
        updatedAt: DateTime.now()
          .minus({ minutes: WEBHOOK_DELIVERY.inFlightMaxMinutes + 1 })
          .toSQL(),
      })
    const stuck = await resend()
    stuck.assertStatus(202)
    assert.include(stuck.body().delivery, { id: delivery.id, status: 'queued' })
    // A new send, a job of its own; the earlier send's job is taken out of the queue.
    assert.deepEqual(dispatched.sent.at(-1), { deliveryId: delivery.id, send: 2 })
    assert.deepEqual(dispatched.withdrawn, [`webhook-delivery-${delivery.id}-1`])

    await delivery.refresh()
    await delivery.merge({ status: 'failed', failure: 'http_status', attempts: 6 }).save()
    const resent = await resend()
    resent.assertStatus(202)
    assert.include(resent.body().delivery, {
      id: delivery.id,
      uuid: delivery.uuid,
      status: 'queued',
      attempts: 0,
      failure: null,
    })
    assert.deepEqual(dispatched.sent.at(-1), { deliveryId: delivery.id, send: 3 })
    // A settled delivery has no job left to withdraw.
    assert.lengthOf(dispatched.withdrawn, 1)

    await delivery.refresh()
    await delivery.merge({ status: 'delivered' }).save()
    await WebhookEndpoint.query().where('id', endpoint.id).update({ active: false })
    ;(await resend()).assertStatus(409)

    // Another endpoint's delivery is not found through this one.
    const other = await createTestWebhook(project)
    ;(
      await client
        .post(
          `/projects/${project.id}/webhooks/${other.endpoint.id}/deliveries/${delivery.id}/resend`,
        )
        .headers(json)
        .loginAs(user)
    ).assertStatus(404)
  })

  test('deleting a webhook deletes its deliveries', async ({ client, assert }) => {
    const { user, project } = await setup('wh-delete@example.com')
    const { endpoint } = await createTestWebhook(project)
    const path = `/projects/${project.id}/webhooks/${endpoint.id}`
    ;(await client.post(`${path}/ping`).headers(json).loginAs(user)).assertStatus(202)

    ;(await client.delete(path).headers(json).loginAs(user)).assertStatus(204)

    assert.isNull(await WebhookEndpoint.find(endpoint.id))
    assert.equal(await deliveriesOf(endpoint.id), 0)
  })
})
