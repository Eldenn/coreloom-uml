import { randomUUID } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import DeliverWebhookJob from '#app/jobs/deliver-webhook_job'
import PruneWebhookDeliveriesJob from '#app/jobs/prune-webhook-deliveries_job'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import {
  WEBHOOK_DELIVERY,
  WEBHOOK_LIMITS,
  WebhookFailure,
  WebhookHeader,
} from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'
import { sendPing } from '#app/webhooks/services/webhook-events'
import WebhookResolver from '#app/webhooks/services/webhook-resolver'
import WebhookSender, {
  type WebhookCall,
  type WebhookCallResult,
} from '#app/webhooks/services/webhook-sender'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import {
  createTestWebhook,
  FakeWebhookResolver,
  FakeWebhookSender,
  localSender,
  localWebhookServer,
  runDeliveryJob,
  stubDispatch,
  verifyWebhookSignature,
} from '#tests/helpers/webhooks'

const ON = { enabled: true, rollout: 100, rules: [] }

async function setup(email: string) {
  const user = await User.create({ email, password: 'a-very-strong-passphrase' })
  await updateFlag(FeatureFlagKey.ArchitectureAgents, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  return { user, project }
}

/** A ping's delivery, queued to the stubbed `dispatch`: the spec runs the job itself. */
async function pingOf(endpoint: WebhookEndpoint) {
  const delivery = await sendPing(endpoint)
  if (typeof delivery === 'string') throw new Error(`The ping was refused: ${delivery}`)
  return delivery
}

/** A `decision.proposed` delivery to `endpoint`, stored as the emitting service stores one. */
function eventDelivery(endpoint: WebhookEndpoint, sends = 1) {
  return WebhookDelivery.create({
    webhookEndpointId: endpoint.id,
    uuid: randomUUID(),
    event: 'decision.proposed',
    body: JSON.stringify({ event: 'decision.proposed', project: { id: endpoint.projectId } }),
    status: 'queued',
    failure: null,
    attempts: 0,
    sends,
    lastStatusCode: null,
    durationMs: null,
  })
}

/** A sender that, during the call, lets `meanwhile` write the delivery's row first. */
class InterruptedSender extends FakeWebhookSender {
  constructor(private readonly meanwhile: () => Promise<unknown>) {
    super([{ status: 500 }])
  }

  override async send(call: WebhookCall): Promise<WebhookCallResult> {
    await this.meanwhile()
    return super.send(call)
  }
}

test.group('Webhooks - delivery job', (group) => {
  let dispatched: ReturnType<typeof stubDispatch>
  let resolver: FakeWebhookResolver
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    resolver = new FakeWebhookResolver({ 'hooks.example.com': ['93.184.216.34'] })
    app.container.swap(WebhookResolver, () => resolver)
    dispatched = stubDispatch(DeliverWebhookJob)
    return () => {
      app.container.restore(WebhookResolver)
      app.container.restore(WebhookSender)
      dispatched.restore()
    }
  })

  test('signs a real call so that the secret answered at creation verifies it', async ({
    assert,
    cleanup,
  }) => {
    const server = await localWebhookServer((_req, res) => res.writeHead(200).end('ok'))
    cleanup(server.close)
    app.container.swap(WebhookSender, () => localSender())
    const { project } = await setup('job-sign@example.com')
    const { endpoint, secret } = await createTestWebhook(project, {
      url: `http://hooks.test:${server.port}/receive?team=7`,
    })
    const delivery = await pingOf(endpoint)
    assert.deepEqual(dispatched.sent, [{ deliveryId: delivery.id, send: 1 }])

    const run = await runDeliveryJob(delivery.id)

    assert.isNull(run.error)
    assert.lengthOf(server.received, 1)
    const { headers, body } = server.received[0]
    assert.equal(body, delivery.body)
    assert.equal(headers['content-type'], 'application/json')
    assert.equal(headers['user-agent'], 'coreloom-uml-webhooks')
    assert.equal(headers[WebhookHeader.Event], 'ping')
    assert.equal(headers[WebhookHeader.Delivery], delivery.uuid)
    const timestamp = headers[WebhookHeader.Timestamp] as string
    assert.closeTo(Number(timestamp), Date.now() / 1000, 30)
    const signature = headers[WebhookHeader.Signature] as string
    assert.isTrue(verifyWebhookSignature(secret, timestamp, body, signature))
    assert.isFalse(verifyWebhookSignature(`${secret}x`, timestamp, body, signature))

    await delivery.refresh()
    assert.include(delivery.toJSON(), {
      status: 'delivered',
      failure: null,
      attempts: 1,
      lastStatusCode: 200,
    })
    // The log line holds ids, the event and figures: never the URL, the secret or the body.
    const logged = JSON.stringify(run.logs)
    assert.include(logged, '"deliveryId"')
    for (const hidden of [secret, signature, 'team=7', 'hooks.test', delivery.body]) {
      assert.notInclude(logged, hidden)
    }
  })

  test('a regenerated secret signs the next attempt; the old one no longer verifies', async ({
    assert,
    cleanup,
  }) => {
    const server = await localWebhookServer((_req, res) => res.writeHead(204).end())
    cleanup(server.close)
    app.container.swap(WebhookSender, () => localSender())
    const { project } = await setup('job-regenerate@example.com')
    const { endpoint, secret } = await createTestWebhook(project, {
      url: `http://hooks.test:${server.port}/receive`,
    })
    const { regenerateSecret } = await import('#app/webhooks/services/webhook-endpoints')
    const fresh = await regenerateSecret(endpoint)

    await runDeliveryJob((await pingOf(endpoint)).id)

    const { headers, body } = server.received[0]
    const timestamp = headers[WebhookHeader.Timestamp] as string
    const signature = headers[WebhookHeader.Signature] as string
    assert.isTrue(verifyWebhookSignature(fresh, timestamp, body, signature))
    assert.isFalse(verifyWebhookSignature(secret, timestamp, body, signature))
  })

  test('a redirect is never followed, nor tried again: the delivery fails at once', async ({
    assert,
    cleanup,
  }) => {
    const target = await localWebhookServer((_req, res) => res.writeHead(200).end())
    cleanup(target.close)
    const server = await localWebhookServer((_req, res) =>
      res.writeHead(302, { location: `http://hooks.test:${target.port}/stolen` }).end(),
    )
    cleanup(server.close)
    app.container.swap(WebhookSender, () => localSender())
    const { project } = await setup('job-redirect@example.com')
    const { endpoint } = await createTestWebhook(project, {
      url: `http://hooks.test:${server.port}/receive`,
    })
    const delivery = await eventDelivery(endpoint)

    const first = await runDeliveryJob(delivery.id, 0)

    assert.isNull(first.error)
    await delivery.refresh()
    assert.include(delivery.toJSON(), {
      status: 'failed',
      failure: 'redirect',
      lastStatusCode: 302,
      attempts: 1,
    })
    assert.lengthOf(server.received, 1)
    assert.lengthOf(target.received, 0)
  })

  test('a ping is attempted once, even when its endpoint fails', async ({ assert, cleanup }) => {
    const server = await localWebhookServer((_req, res) => res.writeHead(503).end())
    cleanup(server.close)
    app.container.swap(WebhookSender, () => localSender())
    const { project } = await setup('job-ping-once@example.com')
    const { endpoint } = await createTestWebhook(project, {
      url: `http://hooks.test:${server.port}/receive`,
    })
    const delivery = await pingOf(endpoint)
    assert.deepEqual(dispatched.options, [
      { attempts: 1, jobId: `webhook-delivery-${delivery.id}-1` },
    ])

    // Even run as a job queued with every attempt, the ping is not retried.
    const run = await runDeliveryJob(delivery.id, 0)

    assert.isNull(run.error)
    await delivery.refresh()
    assert.include(delivery.toJSON(), { status: 'failed', failure: 'http_status', attempts: 1 })

    // An event's delivery failing the same way is retried.
    const event = await eventDelivery(endpoint)
    assert.instanceOf((await runDeliveryJob(event.id, 0)).error, Error)
    await event.refresh()
    assert.equal(event.status, 'retrying')
  })

  test('reads 4 KB of a long answer at most and stores nothing of it', async ({
    assert,
    cleanup,
  }) => {
    const server = await localWebhookServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.write('Quorvexa'.repeat(16 * 1024))
    })
    cleanup(server.close)
    app.container.swap(WebhookSender, () => localSender())
    const { project } = await setup('job-cap@example.com')
    const { endpoint } = await createTestWebhook(project, {
      url: `http://hooks.test:${server.port}/receive`,
    })
    const delivery = await pingOf(endpoint)

    const run = await runDeliveryJob(delivery.id)

    assert.isNull(run.error)
    await delivery.refresh()
    assert.equal(delivery.status, 'delivered')
    assert.isBelow(delivery.durationMs ?? Number.POSITIVE_INFINITY, WEBHOOK_DELIVERY.timeoutMs)
    const row = await db.from('webhook_deliveries').where('id', delivery.id).firstOrFail()
    assert.notInclude(JSON.stringify(row), 'Quorvexa')
    assert.notInclude(JSON.stringify(run.logs), 'Quorvexa')
  })

  test('the address is checked again at each attempt', async ({ assert }) => {
    app.container.swap(WebhookSender, () => new FakeWebhookSender())
    const { project } = await setup('job-rebind@example.com')
    const { endpoint } = await createTestWebhook(project)
    const delivery = await pingOf(endpoint)
    // Registered while public; the name now resolves to a private address.
    resolver.set('hooks.example.com', ['192.168.1.20'])

    const run = await runDeliveryJob(delivery.id)

    assert.isNull(run.error)
    await delivery.refresh()
    assert.include(delivery.toJSON(), { status: 'failed', failure: 'denied_address' })
    await endpoint.refresh()
    assert.equal(endpoint.consecutiveFailures, 1)
  })

  test('disables the endpoint after 20 deliveries in a row that ended failed', async ({
    assert,
  }) => {
    const sender = new FakeWebhookSender([{ status: 500 }])
    app.container.swap(WebhookSender, () => sender)
    const { project } = await setup('job-disable@example.com')
    const { endpoint } = await createTestWebhook(project)

    for (let index = 1; index <= WEBHOOK_LIMITS.disableAfterFailures; index++) {
      const delivery = await eventDelivery(endpoint)
      // The last attempt: the delivery ends failed and counts.
      await runDeliveryJob(delivery.id, WEBHOOK_DELIVERY.attempts - 1)
      await endpoint.refresh()
      assert.equal(endpoint.consecutiveFailures, index)
      assert.equal(endpoint.active, index < WEBHOOK_LIMITS.disableAfterFailures)
    }
    assert.isNotNull(endpoint.disabledAt)

    // A disabled endpoint is not called: a delivery still queued ends without a call.
    const calls = sender.calls.length
    const late = await WebhookDelivery.create({
      webhookEndpointId: endpoint.id,
      uuid: '0b8f5f1e-5d8c-4b9f-9f43-6c0d7c1f1e2a',
      event: 'ping',
      body: '{}',
      status: 'queued',
      failure: null,
      attempts: 0,
      lastStatusCode: null,
      durationMs: null,
    })
    await runDeliveryJob(late.id)
    await late.refresh()
    assert.include(late.toJSON(), { status: 'failed', failure: WebhookFailure.EndpointDisabled })
    assert.equal(sender.calls.length, calls)
  })

  test('an attempt that will be retried does not count; a delivered one resets the count', async ({
    assert,
  }) => {
    const sender = new FakeWebhookSender([{ status: 503 }])
    app.container.swap(WebhookSender, () => sender)
    const { project } = await setup('job-reset@example.com')
    const { endpoint } = await createTestWebhook(project)

    const retried = await eventDelivery(endpoint)
    await runDeliveryJob(retried.id, 0)
    await endpoint.refresh()
    assert.equal(endpoint.consecutiveFailures, 0)

    await WebhookEndpoint.query().where('id', endpoint.id).update({ consecutiveFailures: 7 })
    sender.answers = [{ status: 202 }]
    await runDeliveryJob(retried.id, 1)
    await endpoint.refresh()
    await retried.refresh()
    assert.equal(retried.status, 'delivered')
    assert.equal(endpoint.consecutiveFailures, 0)
  })

  test('a secret that no longer opens fails the delivery without a call', async ({ assert }) => {
    const sender = new FakeWebhookSender()
    app.container.swap(WebhookSender, () => sender)
    const { project } = await setup('job-moved@example.com')
    const first = await createTestWebhook(project)
    const second = await createTestWebhook(project)
    // The first endpoint's ciphertext copied onto the second: bound to the first, it never opens.
    await WebhookEndpoint.query()
      .where('id', second.endpoint.id)
      .update({ sealedSecret: first.endpoint.sealedSecret })
    const delivery = await pingOf(second.endpoint)

    await runDeliveryJob(delivery.id)

    await delivery.refresh()
    assert.include(delivery.toJSON(), { status: 'failed', failure: 'secret_unreadable' })
    assert.lengthOf(sender.calls, 0)
  })

  test('a job of an earlier send neither calls nor writes: a Resend came after it', async ({
    assert,
  }) => {
    const sender = new FakeWebhookSender([{ status: 500 }])
    app.container.swap(WebhookSender, () => sender)
    const { project } = await setup('job-stale-send@example.com')
    const { endpoint } = await createTestWebhook(project)
    // Resent once: its second send is the one in the queue now.
    const delivery = await eventDelivery(endpoint, 2)

    const run = await runDeliveryJob(delivery.id, WEBHOOK_DELIVERY.attempts - 1, 1)

    assert.isNull(run.error)
    assert.lengthOf(sender.calls, 0)
    await delivery.refresh()
    assert.include(delivery.toJSON(), { status: 'queued', attempts: 0, sends: 2 })
    await endpoint.refresh()
    assert.equal(endpoint.consecutiveFailures, 0)
  })

  for (const [label, meanwhile] of [
    ['resent during the call', { sends: 2 }],
    [
      'failed for want of a queue during the call',
      { status: 'failed', failure: 'queue_unavailable' },
    ],
  ] as const) {
    test(`a job whose delivery was ${label} writes nothing and counts nothing`, async ({
      assert,
    }) => {
      const { project } = await setup(`job-superseded-${label.length}@example.com`)
      const { endpoint } = await createTestWebhook(project)
      const delivery = await eventDelivery(endpoint)
      const sender = new InterruptedSender(() =>
        db.from('webhook_deliveries').where('id', delivery.id).update(meanwhile),
      )
      app.container.swap(WebhookSender, () => sender)

      // Its last attempt fails: it would end the delivery and count against the endpoint.
      const last = await runDeliveryJob(delivery.id, WEBHOOK_DELIVERY.attempts - 1, 1)
      // An earlier attempt fails: it would leave the delivery retrying and throw for a retry.
      await db
        .from('webhook_deliveries')
        .where('id', delivery.id)
        .update({ status: 'queued', failure: null, sends: 1 })
      const earlier = await runDeliveryJob(delivery.id, 0, 1)

      assert.lengthOf(sender.calls, 2)
      assert.isNull(last.error)
      assert.isNull(earlier.error)
      await delivery.refresh()
      assert.equal(delivery.attempts, 0)
      assert.isNull(delivery.lastStatusCode)
      assert.notEqual(delivery.status, 'retrying')
      await endpoint.refresh()
      assert.equal(endpoint.consecutiveFailures, 0)
    })
  }

  test('the prune deletes the deliveries past their retention only', async ({ assert }) => {
    const { project } = await setup('job-prune@example.com')
    const { endpoint } = await createTestWebhook(project)
    const old = await eventDelivery(endpoint)
    const recent = await eventDelivery(endpoint)
    await db
      .from('webhook_deliveries')
      .where('id', old.id)
      .update({
        created_at: new Date(Date.now() - (WEBHOOK_DELIVERY.retentionDays + 1) * 86_400_000),
      })

    const job = new PruneWebhookDeliveriesJob()
    job.data = {}
    job.logger = { info: () => {} } as never
    await job.process()

    assert.isNull(await WebhookDelivery.find(old.id))
    assert.isNotNull(await WebhookDelivery.find(recent.id))
  })
})
