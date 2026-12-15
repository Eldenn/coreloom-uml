import { createHmac } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { Group, TestContext } from '@japa/runner/core'
import queue from '@nemoventures/adonis-jobs/services/main'
import type { CreatedApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'
import { DECISION_STATUSES } from '#app/decisions/constants/decision'
import Decision from '#app/decisions/models/decision'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import DeliverWebhookJob from '#app/jobs/deliver-webhook_job'
import PruneWebhookDeliveriesJob from '#app/jobs/prune-webhook-deliveries_job'
import { McpTool } from '#app/mcp/constants/mcp'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import {
  WEBHOOK_DELIVERY,
  WEBHOOK_LIMITS,
  WEBHOOK_TESTS_PER_MINUTE,
  WEBHOOKS_QUEUE,
  WebhookEvent,
  WebhookFailure,
  WebhookHeader,
  WebhookUrlRefusalReason,
} from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'
import { emitWebhookEvent } from '#app/webhooks/services/webhook-events'
import WebhookResolver from '#app/webhooks/services/webhook-resolver'
import WebhookSender from '#app/webhooks/services/webhook-sender'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { captureLogs, dumpDatabase } from '#tests/helpers/leaks'
import {
  createTestWebhook,
  FakeWebhookResolver,
  FakeWebhookSender,
  type LoggedLine,
  localSender,
  localWebhookServer,
  queueTestDelivery,
  runDeliveryJob,
  stubDispatch,
} from '#tests/helpers/webhooks'

/*
 * Acceptance specs of outbound webhooks (#246), written from the ticket's criteria and the API
 * contract, independently of the backend's own specs (which cover some criteria too: see the
 * QA report). No test reaches a real network or DNS: names resolve through `FakeWebhookResolver`
 * and the only server called is a local one on 127.0.0.1.
 */

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 0, rules: [] }
const PUBLIC = '93.184.216.34'
const LAST_ATTEMPT = WEBHOOK_DELIVERY.attempts - 1

/** Markers that must never leave in a payload, a row, a log or a job. */
const PROJECT_NAME = 'Kestrovian'
const PROJECT_DESCRIPTION = 'Dalmurex description'
const DECISION_TITLE = 'Zentrulix: how are mails sent now?'
const DECISION_CONTEXT = 'Vorpanel private context.'
const OPTION_A = 'Optimarq'
const OPTION_B = 'Brelvox'

async function setup(email: string, { webhooks = true } = {}) {
  const user = await User.create({ email, password: 'a-very-strong-passphrase' })
  await updateFlag(FeatureFlagKey.ArchitectureAgents, webhooks ? ON : OFF, user)
  await updateFlag(FeatureFlagKey.DesignRecords, ON, user)
  await updateFlag(FeatureFlagKey.McpServer, ON, user)
  const project = await Project.create({
    userId: user.id,
    name: PROJECT_NAME,
    description: PROJECT_DESCRIPTION,
  })
  return { user, project }
}

function createViaRoute(client: Client, user: User, projectId: number, body: object) {
  return client
    .post(`/projects/${projectId}/webhooks`)
    .headers(json)
    .loginAs(user)
    .json({ events: ['decision.proposed'], ...body })
}

const occurrences = (text: string, needle: string) => text.split(needle).length - 1

/** What a receiver computes, written here from the contract, not from the app's code. */
const receiverSignature = (secret: string, timestamp: string, rawBody: string) =>
  `sha256=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`

async function writeToken(client: Client, user: User, abilities = ['read', 'write']) {
  const response = await client
    .post('/account/api-tokens')
    .headers(json)
    .loginAs(user)
    .json({ name: 'Agent', abilities, expiresInDays: 30 })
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
          title: DECISION_TITLE,
          context: DECISION_CONTEXT,
          options: [{ name: OPTION_A }, { name: OPTION_B }],
          chosen: OPTION_B,
        },
      },
    })
  response.assertStatus(200)
  const result = response.body().result as { content: { text: string }[]; isError?: true }
  if (result.isError) throw new Error(result.content[0]?.text)
  return Decision.findOrFail(JSON.parse(result.content[0].text).id)
}

/**
 * Swaps the resolver (`hooks.test` and `hooks.example.com` public unless told) and stubs the
 * queue for each test.
 */
function useFakes(group: Group) {
  const state = {
    resolver: new FakeWebhookResolver(),
    dispatched: { sent: [] as unknown[], restore: () => {} },
  }
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    state.resolver = new FakeWebhookResolver({
      'hooks.test': [PUBLIC],
      'hooks.example.com': [PUBLIC],
    })
    app.container.swap(WebhookResolver, () => state.resolver)
    state.dispatched = stubDispatch(DeliverWebhookJob)
    return () => {
      app.container.restore(WebhookResolver)
      app.container.restore(WebhookSender)
      state.dispatched.restore()
    }
  })
  return state
}

test.group('Webhooks acceptance - AC1 signature', (group) => {
  const fakes = useFakes(group)

  test('a receiver verifies each delivery with the secret answered at creation, then at regeneration', async ({
    client,
    assert,
    cleanup,
  }) => {
    const server = await localWebhookServer((_req, res) => res.writeHead(200).end('ok'))
    cleanup(server.close)
    const { user, project } = await setup('acc-sign@example.com')
    const base = `/projects/${project.id}/webhooks`

    const created = await createViaRoute(client, user, project.id, {
      url: `http://hooks.test:${server.port}/in?team=7`,
    })
    created.assertStatus(201)
    const { webhook, secret } = created.body()
    assert.equal(occurrences(JSON.stringify(created.body()), secret), 1)

    // Delivery time: hooks.test now reaches the local receiver.
    app.container.swap(WebhookSender, () => localSender())
    const pinged = await client.post(`${base}/${webhook.id}/ping`).headers(json).loginAs(user)
    pinged.assertStatus(202)
    const deliveryId = pinged.body().delivery.id
    assert.deepEqual(fakes.dispatched.sent, [{ deliveryId, send: 1 }])
    assert.isNull((await runDeliveryJob(deliveryId)).error)

    const row = await WebhookDelivery.findOrFail(deliveryId)
    const first = server.received[0]
    const timestamp = first.headers[WebhookHeader.Timestamp] as string
    assert.match(timestamp, /^\d+$/)
    assert.closeTo(Number(timestamp), Date.now() / 1000, 30)
    assert.equal(first.headers[WebhookHeader.Event], 'ping')
    assert.equal(first.headers[WebhookHeader.Delivery], row.uuid)
    assert.equal(first.headers[WebhookHeader.Delivery], pinged.body().delivery.uuid)
    assert.equal(
      first.headers[WebhookHeader.Signature],
      receiverSignature(secret, timestamp, first.body),
    )
    // One byte changed in the body, or another timestamp: no longer matches.
    assert.notEqual(
      first.headers[WebhookHeader.Signature],
      receiverSignature(secret, timestamp, `${first.body} `),
    )
    assert.notEqual(
      first.headers[WebhookHeader.Signature],
      receiverSignature(secret, String(Number(timestamp) + 1), first.body),
    )

    const regenerated = await client
      .post(`${base}/${webhook.id}/secret`)
      .headers(json)
      .loginAs(user)
    regenerated.assertStatus(200)
    const fresh = regenerated.body().secret as string
    assert.notEqual(fresh, secret)
    assert.equal(occurrences(JSON.stringify(regenerated.body()), fresh), 1)

    const resent = await client
      .post(`${base}/${webhook.id}/deliveries/${deliveryId}/resend`)
      .headers(json)
      .loginAs(user)
    resent.assertStatus(202)
    assert.isNull((await runDeliveryJob(deliveryId)).error)

    assert.lengthOf(server.received, 2)
    const second = server.received[1]
    const secondTimestamp = second.headers[WebhookHeader.Timestamp] as string
    assert.equal(second.headers[WebhookHeader.Delivery], row.uuid)
    assert.equal(second.body, first.body)
    assert.equal(
      second.headers[WebhookHeader.Signature],
      receiverSignature(fresh, secondTimestamp, second.body),
    )
    assert.notEqual(
      second.headers[WebhookHeader.Signature],
      receiverSignature(secret, secondTimestamp, second.body),
    )
  })
})

/** Private and reserved addresses of the ticket, at the edges of each range where it matters. */
const DENIED_ADDRESSES = [
  '10.0.0.1',
  '10.255.255.255',
  '172.16.0.1',
  '172.31.255.254',
  '192.168.0.1',
  '192.168.255.255',
  '169.254.169.254',
  '100.64.0.1',
  '100.127.255.254',
  '127.0.0.1',
  '127.255.255.254',
  '0.0.0.0',
  '0.255.255.255',
  '::1',
  'fc00::1',
  'fdff:ffff::1',
  'fe80::1',
  'febf::1',
  '::ffff:127.0.0.1',
  '::ffff:10.0.0.1',
]

/** IP literals (and other spellings of one) that a URL may carry. */
const DENIED_LITERALS = [
  'http://10.0.0.1/hook',
  'http://172.16.0.1/hook',
  'http://192.168.1.1/hook',
  'http://169.254.169.254/latest/meta-data/',
  'http://100.64.0.1/hook',
  'http://127.0.0.1:3333/hook',
  'http://0.0.0.0/hook',
  'http://[::1]/hook',
  'http://[::]/hook',
  'http://[fc00::1]/hook',
  'http://[fd00::1]/hook',
  'http://[fe80::1]/hook',
  'http://[::ffff:127.0.0.1]/hook',
  'http://[::ffff:7f00:1]/hook',
  'http://2130706433/hook',
  'http://0x7f.0.0.1/hook',
  'http://0177.0.0.1/hook',
  'http://127.1/hook',
]

test.group('Webhooks acceptance - AC2 private and reserved addresses', (group) => {
  const fakes = useFakes(group)

  test('registration refuses a name resolving to any denied address, or to several with one denied', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('acc-denied-names@example.com')
    const cases: [string, string[]][] = DENIED_ADDRESSES.map((address, index) => [
      `h${index}.test`,
      [address],
    ])
    cases.push(['mixed-v4.test', [PUBLIC, '8.8.8.8', '192.168.1.1']])
    cases.push(['mixed-v6.test', ['2606:4700:4700::1111', 'fe80::1']])
    cases.push(['mixed-first.test', ['10.0.0.1', PUBLIC]])
    for (const [name, addresses] of cases) fakes.resolver.set(name, addresses)

    for (const [name, addresses] of cases) {
      const answer = await createViaRoute(client, user, project.id, {
        url: `http://${name}/hook`,
      })
      answer.assertStatus(422)
      assert.equal(
        answer.body().error.reason,
        WebhookUrlRefusalReason.AddressRefused,
        addresses.join(','),
      )
      assert.equal(answer.body().error.field, 'url')
      assert.notInclude(answer.body().error.message, name)
    }
    assert.lengthOf(await WebhookEndpoint.query().where('projectId', project.id), 0)
  })

  test('registration refuses a denied IP literal, whatever its spelling, without resolving it', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('acc-denied-literals@example.com')

    for (const url of DENIED_LITERALS) {
      const answer = await createViaRoute(client, user, project.id, { url })
      answer.assertStatus(422)
      assert.equal(answer.body().error.reason, WebhookUrlRefusalReason.AddressRefused, url)
    }
    assert.deepEqual(fakes.resolver.asked, [])
    assert.lengthOf(await WebhookEndpoint.query().where('projectId', project.id), 0)
  })

  test('registration accepts the public addresses just outside the denied ranges', async ({
    client,
  }) => {
    const { user, project } = await setup('acc-denied-edges@example.com')
    const edges = ['11.0.0.0', '172.32.0.0', '100.128.0.0', '169.255.0.0']
    for (const [index, address] of edges.entries()) {
      fakes.resolver.set(`edge${index}.test`, [address])
      ;(
        await createViaRoute(client, user, project.id, { url: `http://edge${index}.test/hook` })
      ).assertStatus(201)
    }
  })

  test('a name public at registration and private at delivery is never called', async ({
    client,
    assert,
    cleanup,
  }) => {
    const server = await localWebhookServer((_req, res) => res.writeHead(200).end())
    cleanup(server.close)
    const { user, project } = await setup('acc-denied-rebind@example.com')
    const created = await createViaRoute(client, user, project.id, {
      url: `http://hooks.test:${server.port}/hook`,
    })
    created.assertStatus(201)
    const endpoint = await WebhookEndpoint.findOrFail(created.body().webhook.id)

    // Delivery-time resolver. 127.0.0.1 comes first and is let through on purpose: a guard that
    // only looked at the first address would reach the local server, never a real network.
    const atDelivery = new FakeWebhookResolver({ 'hooks.test': ['127.0.0.1'] })
    app.container.swap(
      WebhookSender,
      () =>
        new WebhookSender({
          resolver: atDelivery,
          requireHttps: false,
          allowedAddresses: ['127.0.0.1'],
        }),
    )
    // Control: the harness does reach the receiver when nothing is denied.
    const control = await queueTestDelivery(endpoint)
    assert.isNull((await runDeliveryJob(control.id)).error)
    assert.lengthOf(server.received, 1)

    // One address per range of the ticket (under the 20 failures that would disable the endpoint).
    const rebinds = [
      '10.0.0.1',
      '172.31.255.254',
      '192.168.0.1',
      '169.254.169.254',
      '100.64.0.1',
      '127.0.0.2',
      '0.0.0.0',
      '::1',
      'fdff:ffff::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.1',
    ]
    for (const address of rebinds) {
      atDelivery.set('hooks.test', ['127.0.0.1', address])
      const delivery = await queueTestDelivery(endpoint)
      const run = await runDeliveryJob(delivery.id)
      assert.isNull(run.error, address)
      await delivery.refresh()
      assert.include(
        delivery.toJSON(),
        { status: 'failed', failure: WebhookFailure.DeniedAddress, lastStatusCode: null },
        address,
      )
    }

    // Loopback alone, with nothing let through (the production guard): not called either.
    app.container.swap(
      WebhookSender,
      () => new WebhookSender({ resolver: atDelivery, requireHttps: false }),
    )
    atDelivery.set('hooks.test', ['127.0.0.1'])
    const loopback = await queueTestDelivery(endpoint)
    await runDeliveryJob(loopback.id)
    await loopback.refresh()
    assert.include(loopback.toJSON(), { status: 'failed', failure: WebhookFailure.DeniedAddress })

    assert.lengthOf(server.received, 1)
  })
})

test.group('Webhooks acceptance - AC3 redirects', (group) => {
  useFakes(group)

  for (const status of [301, 302, 303, 307, 308]) {
    test(`a ${status} is not followed nor tried again: one request, a counted failure`, async ({
      assert,
      cleanup,
    }) => {
      const target = await localWebhookServer((_req, res) => res.writeHead(200).end())
      cleanup(target.close)
      const server = await localWebhookServer((_req, res) =>
        res.writeHead(status, { location: `http://127.0.0.1:${target.port}/stolen` }).end(),
      )
      cleanup(server.close)
      app.container.swap(WebhookSender, () => localSender())
      const { project } = await setup(`acc-redirect-${status}@example.com`)
      const { endpoint } = await createTestWebhook(project, {
        url: `http://hooks.test:${server.port}/hook`,
      })
      const delivery = await queueTestDelivery(endpoint)

      // The first attempt ends the delivery: a redirect is not retried (security S-4).
      const first = await runDeliveryJob(delivery.id, 0)
      assert.isNull(first.error)
      assert.lengthOf(server.received, 1)
      await delivery.refresh()
      assert.include(delivery.toJSON(), {
        status: 'failed',
        failure: 'redirect',
        lastStatusCode: status,
        attempts: 1,
      })
      await endpoint.refresh()
      assert.equal(endpoint.consecutiveFailures, 1)
      assert.lengthOf(target.received, 0)
    })
  }
})

test.group('Webhooks acceptance - AC4 answer read on 4 KB, never stored', (group) => {
  useFakes(group)

  for (const status of [200, 500]) {
    test(`a 1 MB answer with ${status}: 4 KB read at most, nothing of it stored or logged`, async ({
      assert,
      cleanup,
    }) => {
      const marker = 'Answermark'
      const megabyte = marker.repeat(Math.ceil((1024 * 1024) / marker.length))
      const server = await localWebhookServer((_req, res) => {
        res.writeHead(status, { 'content-type': 'text/plain' })
        res.end(megabyte)
      })
      cleanup(server.close)

      const direct = await localSender().send({
        url: `http://hooks.test:${server.port}/hook`,
        body: '{}',
        headers: { 'content-type': 'application/json' },
      })
      assert.isAtMost(direct.answerBytes, WEBHOOK_DELIVERY.answerMaxBytes)
      assert.notInclude(JSON.stringify(direct), marker)

      app.container.swap(WebhookSender, () => localSender())
      const { project } = await setup(`acc-answer-${status}@example.com`)
      const { endpoint } = await createTestWebhook(project, {
        url: `http://hooks.test:${server.port}/hook`,
      })
      const delivery = await queueTestDelivery(endpoint)
      const logs = captureLogs()
      const run = await runDeliveryJob(delivery.id, LAST_ATTEMPT).finally(logs.restore)

      await delivery.refresh()
      assert.equal(delivery.status, status === 200 ? 'delivered' : 'failed')
      assert.equal(delivery.lastStatusCode, status)
      assert.notInclude(await dumpDatabase(), marker)
      assert.notInclude(JSON.stringify(run.logs), marker)
      assert.notInclude(logs.lines.join('\n'), marker)
    })
  }
})

test.group('Webhooks acceptance - AC5 10 s per call', (group) => {
  useFakes(group)

  test('the call limit is 10 s and the container sender does not override it', async ({
    assert,
  }) => {
    assert.equal(WEBHOOK_DELIVERY.timeoutMs, 10_000)
    const sender = await app.container.make(WebhookSender)
    const options = (sender as unknown as { options: { timeoutMs?: number } }).options
    assert.isUndefined(options.timeoutMs)
  })

  test('a receiver that never answers ends as a timed-out attempt, then a failed delivery', async ({
    assert,
    cleanup,
  }) => {
    const server = await localWebhookServer(() => {})
    cleanup(server.close)
    const silentResolver = new FakeWebhookResolver({ 'hooks.test': ['127.0.0.1'] })
    app.container.swap(WebhookSender, () => localSender(silentResolver, { timeoutMs: 200 }))
    const { project } = await setup('acc-timeout@example.com')
    const { endpoint } = await createTestWebhook(project, {
      url: `http://hooks.test:${server.port}/hook`,
    })
    const delivery = await queueTestDelivery(endpoint)

    const first = await runDeliveryJob(delivery.id, 0)
    assert.instanceOf(first.error, Error)
    await delivery.refresh()
    assert.include(delivery.toJSON(), {
      status: 'retrying',
      failure: WebhookFailure.Timeout,
      lastStatusCode: null,
    })
    assert.isBelow(delivery.durationMs ?? Number.POSITIVE_INFINITY, 2_000)

    await runDeliveryJob(delivery.id, LAST_ATTEMPT)
    await delivery.refresh()
    assert.include(delivery.toJSON(), { status: 'failed', failure: WebhookFailure.Timeout })
    await endpoint.refresh()
    assert.equal(endpoint.consecutiveFailures, 1)
  })
})

test.group('Webhooks acceptance - AC6 disabling after 20 failed deliveries', (group) => {
  const fakes = useFakes(group)

  async function failDeliveries(endpoint: WebhookEndpoint, count: number) {
    for (let index = 0; index < count; index++) {
      const delivery = await queueTestDelivery(endpoint)
      await runDeliveryJob(delivery.id, LAST_ATTEMPT)
    }
  }

  test('a success resets the count; 20 in a row disable; no delivery after; resend refused', async ({
    client,
    assert,
  }) => {
    const sender = new FakeWebhookSender([{ status: 500 }])
    app.container.swap(WebhookSender, () => sender)
    const { user, project } = await setup('acc-disable@example.com')
    const { endpoint } = await createTestWebhook(project)
    const threshold = WEBHOOK_LIMITS.disableAfterFailures
    assert.equal(threshold, 20)

    await failDeliveries(endpoint, threshold - 1)
    sender.answers = [{ status: 200 }]
    const success = await queueTestDelivery(endpoint)
    await runDeliveryJob(success.id)
    await endpoint.refresh()
    assert.equal(endpoint.consecutiveFailures, 0)

    sender.answers = [{ status: 500 }]
    await failDeliveries(endpoint, threshold - 1)
    await endpoint.refresh()
    assert.include(endpoint.toJSON(), { active: true, consecutiveFailures: threshold - 1 })
    assert.isNull(endpoint.disabledAt)

    await failDeliveries(endpoint, 1)
    await endpoint.refresh()
    assert.isFalse(endpoint.active)
    assert.equal(endpoint.consecutiveFailures, threshold)
    assert.isNotNull(endpoint.disabledAt)

    // The 21st event: no delivery row, nothing queued.
    const rows = await WebhookDelivery.query().where('webhookEndpointId', endpoint.id)
    const queuedBefore = fakes.dispatched.sent.length
    const queued = await emitWebhookEvent(WebhookEvent.DecisionProposed, project, {
      decision: { id: 1, origin: 'agent', status: 'proposed' },
    })
    assert.equal(queued, 0)
    assert.lengthOf(
      await WebhookDelivery.query().where('webhookEndpointId', endpoint.id),
      rows.length,
    )
    assert.lengthOf(fakes.dispatched.sent, queuedBefore)

    // Resend of a settled delivery on the disabled endpoint: refused.
    const last = rows.at(-1) as WebhookDelivery
    const resend = await client
      .post(`/projects/${project.id}/webhooks/${endpoint.id}/deliveries/${last.id}/resend`)
      .headers(json)
      .loginAs(user)
    resend.assertStatus(409)
    assert.lengthOf(fakes.dispatched.sent, queuedBefore)
    await last.refresh()
    assert.equal(last.status, 'failed')
  })
})

test.group('Webhooks acceptance - AC7 the secret is never returned or logged', (group) => {
  const fakes = useFakes(group)

  test('the resend answer and the delivery log hold no secret', async ({
    client,
    assert,
    cleanup,
  }) => {
    const server = await localWebhookServer((_req, res) => res.writeHead(200).end())
    cleanup(server.close)
    app.container.swap(WebhookSender, () => localSender())
    const { user, project } = await setup('acc-secret-resend@example.com')
    const created = await createViaRoute(client, user, project.id, {
      url: `http://hooks.test:${server.port}/hook`,
    })
    const { webhook, secret } = created.body()
    const base = `/projects/${project.id}/webhooks/${webhook.id}`
    const pinged = await client.post(`${base}/ping`).headers(json).loginAs(user)
    await runDeliveryJob(pinged.body().delivery.id)

    const resent = await client
      .post(`${base}/deliveries/${pinged.body().delivery.id}/resend`)
      .headers(json)
      .loginAs(user)
    const log = await client.get(`${base}/deliveries`).headers(json).loginAs(user)

    for (const answer of [pinged, resent, log]) {
      assert.isBelow(answer.status(), 300)
      const text = JSON.stringify(answer.body())
      for (const hidden of [secret, 'whsec_', 'sha256=', '"secret"', '"body"']) {
        assert.notInclude(text, hidden)
      }
    }
  })

  test('the job queued in Redis holds the delivery id only', async ({ client, assert }) => {
    const webhooksQueue = queue.useQueue(WEBHOOKS_QUEUE)
    await webhooksQueue.drain(true)
    const { user, project } = await setup('acc-secret-redis@example.com')
    const created = await createViaRoute(client, user, project.id, {
      url: 'http://hooks.test/hook?token=Urlmark',
      events: ['decision.proposed'],
    })
    const { webhook, secret } = created.body()
    // The real queue (Redis), not the stub.
    fakes.dispatched.restore()
    try {
      const pinged = await client
        .post(`/projects/${project.id}/webhooks/${webhook.id}/ping`)
        .headers(json)
        .loginAs(user)
      pinged.assertStatus(202)
      assert.equal(pinged.body().delivery.status, 'queued')
      const emitted = await emitWebhookEvent(WebhookEvent.DecisionProposed, project, {
        decision: { id: 1, origin: 'agent', status: 'proposed' },
      })
      assert.equal(emitted, 1)

      const jobs = await webhooksQueue.getJobs(['waiting', 'delayed', 'active', 'prioritized'])
      const ours = jobs.filter((job) => job.name === 'DeliverWebhookJob')
      const deliveryIds = (
        await WebhookDelivery.query().where('webhookEndpointId', webhook.id)
      ).map((row) => row.id)
      assert.sameMembers(
        ours.map((job) => (job.data as { deliveryId: number }).deliveryId),
        deliveryIds,
      )
      for (const job of ours) {
        // Ids only: the delivery and its send, also the job's own id.
        assert.deepEqual(Object.keys(job.data), ['deliveryId', 'send'])
        const { deliveryId, send } = job.data as { deliveryId: number; send: number }
        assert.equal(job.id, `webhook-delivery-${deliveryId}-${send}`)
        const stored = JSON.stringify(job.asJSON())
        for (const hidden of [secret, 'whsec_', 'sha256=', 'Urlmark', 'hooks.test', PROJECT_NAME]) {
          assert.notInclude(stored, hidden)
        }
      }
    } finally {
      await webhooksQueue.drain(true)
    }
  })

  test('no log line holds the secret, a signature, the URL or the body, whatever the outcome', async ({
    assert,
    cleanup,
  }) => {
    let mode: 'ok' | 'error' | 'redirect' | 'silent' = 'ok'
    const server = await localWebhookServer((_req, res) => {
      if (mode === 'ok') res.writeHead(200).end()
      else if (mode === 'error') res.writeHead(500).end('broken')
      else if (mode === 'redirect') res.writeHead(302, { location: 'http://127.0.0.1:1/' }).end()
    })
    cleanup(server.close)
    const resolver = new FakeWebhookResolver({ 'hooks.test': ['127.0.0.1'] })
    app.container.swap(WebhookSender, () => localSender(resolver, { timeoutMs: 200 }))
    const { project } = await setup('acc-secret-logs@example.com')
    const { endpoint, secret } = await createTestWebhook(project, {
      url: `http://hooks.test:${server.port}/receive?token=Urlmark`,
    })
    const logs = captureLogs()
    const jobLogs: LoggedLine[] = []
    const errors: string[] = []
    const bodies: string[] = []
    try {
      for (const next of ['ok', 'error', 'redirect', 'silent'] as const) {
        mode = next
        const delivery = await queueTestDelivery(endpoint)
        bodies.push(delivery.body)
        for (const attemptsMade of [0, LAST_ATTEMPT]) {
          const run = await runDeliveryJob(delivery.id, attemptsMade)
          jobLogs.push(...run.logs)
          if (run.error) errors.push(`${run.error.message}\n${run.error.stack ?? ''}`)
          if (next === 'ok') break
        }
      }
      // Denied at delivery, and a queue that cannot be reached.
      resolver.set('hooks.test', ['10.0.0.9'])
      const denied = await queueTestDelivery(endpoint)
      jobLogs.push(...(await runDeliveryJob(denied.id)).logs)
      const down = stubDispatch(DeliverWebhookJob, { fail: true })
      await queueTestDelivery(endpoint).finally(down.restore)
    } finally {
      logs.restore()
    }

    const signatures = server.received.map((request) => request.headers[WebhookHeader.Signature])
    assert.isAbove(signatures.length, 3)
    const everything = [JSON.stringify(jobLogs), logs.lines.join('\n'), errors.join('\n')].join(
      '\n',
    )
    assert.include(everything, '"deliveryId"')
    for (const hidden of [
      secret,
      'whsec_',
      'sha256=',
      ...signatures.map(String),
      'Urlmark',
      'hooks.test',
      ...bodies,
    ]) {
      assert.notInclude(everything, hidden)
    }
  })
})

test.group('Webhooks acceptance - AC8 access', (group) => {
  useFakes(group)

  /** Every webhook route, by method and path. */
  async function routesOf(project: Project) {
    const { endpoint } = await createTestWebhook(project)
    const delivery = await queueTestDelivery(endpoint)
    await delivery.merge({ status: 'failed', failure: 'http_status' }).save()
    const base = `/projects/${project.id}/webhooks`
    const one = `${base}/${endpoint.id}`
    return [
      ['get', base],
      ['post', base],
      ['patch', one],
      ['delete', one],
      ['post', `${one}/secret`],
      ['post', `${one}/ping`],
      ['get', `${one}/deliveries`],
      ['post', `${one}/deliveries/${delivery.id}/resend`],
    ] as const
  }

  const body = { url: 'http://hooks.test/hook', events: ['decision.proposed'], active: true }

  test('every route answers 404 while the flag is off for the caller', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('acc-access-off@example.com', { webhooks: false })
    for (const [method, path] of await routesOf(project)) {
      const answer = await client[method](path).headers(json).loginAs(user).json(body)
      assert.equal(answer.status(), 404, `${method} ${path}`)
    }
    assert.lengthOf(await WebhookEndpoint.query().where('projectId', project.id), 1)
  })

  test("every route answers 404 for another account's project", async ({ client, assert }) => {
    const owner = await setup('acc-access-owner@example.com')
    const other = await setup('acc-access-other@example.com')
    for (const [method, path] of await routesOf(owner.project)) {
      const answer = await client[method](path).headers(json).loginAs(other.user).json(body)
      assert.equal(answer.status(), 404, `${method} ${path}`)
    }
    const [endpoint] = await WebhookEndpoint.query().where('projectId', owner.project.id)
    assert.include(endpoint.toJSON(), { active: true })
  })

  test('every route answers 401 without a session, and to an API token even with write', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('acc-access-token@example.com')
    const token = await writeToken(client, user)
    for (const [method, path] of await routesOf(project)) {
      const anonymous = await client[method](path).headers(json).json(body)
      assert.equal(anonymous.status(), 401, `anonymous ${method} ${path}`)
      const bearer = await client[method](path)
        .headers(json)
        .header('authorization', `Bearer ${token}`)
        .json(body)
      assert.equal(bearer.status(), 401, `token ${method} ${path}`)
    }
    assert.lengthOf(await WebhookEndpoint.query().where('projectId', project.id), 1)
  })

  test('pings and resends share one budget per account', async ({ client }) => {
    const { user, project } = await setup('acc-access-throttle@example.com')
    const { endpoint } = await createTestWebhook(project)
    const delivery = await queueTestDelivery(endpoint)
    await delivery.merge({ status: 'failed', failure: 'http_status' }).save()
    const base = `/projects/${project.id}/webhooks/${endpoint.id}`
    for (let index = 0; index < WEBHOOK_TESTS_PER_MINUTE; index++) {
      ;(await client.post(`${base}/ping`).headers(json).loginAs(user)).assertStatus(202)
      // Settled, as the job would: a ping waits while one is in flight.
      await WebhookDelivery.query()
        .where('webhookEndpointId', endpoint.id)
        .update({ status: 'failed', failure: 'http_status' })
    }
    ;(
      await client.post(`${base}/deliveries/${delivery.id}/resend`).headers(json).loginAs(user)
    ).assertStatus(429)
  })
})

test.group('Webhooks acceptance - AC9 limits', (group) => {
  useFakes(group)

  test('a disabled webhook still counts toward the five; deleting one frees a place', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('acc-limits@example.com')
    const ids: number[] = []
    for (let index = 0; index < WEBHOOK_LIMITS.perProject; index++) {
      const answer = await createViaRoute(client, user, project.id, {
        url: `http://hooks.test/hook${index}`,
      })
      answer.assertStatus(201)
      ids.push(answer.body().webhook.id)
    }
    await WebhookEndpoint.query().where('id', ids[0]).update({ active: false })

    const sixth = await createViaRoute(client, user, project.id, { url: 'http://hooks.test/6' })
    sixth.assertStatus(409)
    assert.notInclude(JSON.stringify(sixth.body()), 'whsec_')

    ;(
      await client.delete(`/projects/${project.id}/webhooks/${ids[0]}`).headers(json).loginAs(user)
    ).assertStatus(204)
    ;(await createViaRoute(client, user, project.id, { url: 'http://hooks.test/6' })).assertStatus(
      201,
    )
  })
})

test.group('Webhooks acceptance - AC10 events', (group) => {
  const fakes = useFakes(group)

  test('nothing is queued when no active endpoint subscribed to the event', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('acc-events-none@example.com')
    await createTestWebhook(project, { events: ['proposal.created'] })
    const disabled = await createTestWebhook(project, {
      events: ['decision.proposed', 'decision.reviewed'],
    })
    await WebhookEndpoint.query().where('id', disabled.endpoint.id).update({ active: false })
    const token = await writeToken(client, user)

    const kept = await propose(client, token, project.id)
    const dismissed = await propose(client, token, project.id)
    ;(
      await client
        .patch(`/decisions/${kept.id}`)
        .headers(json)
        .loginAs(user)
        .json({ origin: 'owner' })
    ).assertStatus(200)
    ;(await client.delete(`/decisions/${dismissed.id}`).headers(json).loginAs(user)).assertStatus(
      204,
    )

    assert.lengthOf(fakes.dispatched.sent, 0)
    const endpointIds = (await WebhookEndpoint.query().where('projectId', project.id)).map(
      (endpoint) => endpoint.id,
    )
    assert.lengthOf(await WebhookDelivery.query().whereIn('webhookEndpointId', endpointIds), 0)
  })

  test('payloads hold ids, enums, a date and the link only, for each decision event', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('acc-events-payload@example.com')
    const { endpoint } = await createTestWebhook(project, {
      events: ['decision.proposed', 'decision.reviewed'],
    })
    const token = await writeToken(client, user)
    const kept = await propose(client, token, project.id)
    const dismissed = await propose(client, token, project.id)
    ;(
      await client
        .patch(`/decisions/${kept.id}`)
        .headers(json)
        .loginAs(user)
        .json({ origin: 'owner' })
    ).assertStatus(200)
    ;(await client.delete(`/decisions/${dismissed.id}`).headers(json).loginAs(user)).assertStatus(
      204,
    )

    const rows = await WebhookDelivery.query()
      .where('webhookEndpointId', endpoint.id)
      .orderBy('id', 'asc')
    assert.deepEqual(
      rows.map((row) => row.event),
      ['decision.proposed', 'decision.proposed', 'decision.reviewed', 'decision.reviewed'],
    )
    assert.deepEqual(
      fakes.dispatched.sent,
      rows.map((row) => ({ deliveryId: row.id, send: 1 })),
    )
    const outcomes: (string | undefined)[] = []
    for (const row of rows) {
      const payload = JSON.parse(row.body)
      const isReviewed = row.event === 'decision.reviewed'
      assert.deepEqual(Object.keys(payload).sort(), [
        'createdAt',
        'decision',
        'event',
        'id',
        'project',
        'url',
      ])
      assert.equal(payload.id, row.uuid)
      assert.equal(payload.event, row.event)
      assert.isFalse(Number.isNaN(Date.parse(payload.createdAt)))
      assert.deepEqual(payload.project, { id: project.id })
      assert.match(payload.url, new RegExp(`/projects/${project.id}\\?tab=design$`))
      assert.deepEqual(
        Object.keys(payload.decision).sort(),
        isReviewed ? ['id', 'origin', 'outcome', 'status'] : ['id', 'origin', 'status'],
      )
      assert.include([kept.id, dismissed.id], payload.decision.id)
      assert.include(['agent', 'owner'], payload.decision.origin)
      assert.include(DECISION_STATUSES, payload.decision.status)
      outcomes.push(payload.decision.outcome)
      for (const hidden of [
        PROJECT_NAME,
        PROJECT_DESCRIPTION,
        DECISION_TITLE,
        DECISION_CONTEXT,
        OPTION_A,
        OPTION_B,
        user.email,
      ]) {
        assert.notInclude(row.body, hidden)
      }
    }
    assert.deepEqual(outcomes, [undefined, undefined, 'kept', 'dismissed'])
  })
})

test.group('Webhooks acceptance - AC11 retention', (group) => {
  useFakes(group)

  test('the prune deletes deliveries past 30 days, of every endpoint, and keeps the newer', async ({
    assert,
  }) => {
    const first = await setup('acc-prune-a@example.com')
    const second = await setup('acc-prune-b@example.com')
    const a = await createTestWebhook(first.project)
    const b = await createTestWebhook(second.project)
    const day = 86_400_000
    const hour = 3_600_000
    const ages = {
      keptFresh: 0,
      keptAlmost: 29 * day + 23 * hour,
      prunedJustPast: 30 * day + hour,
      prunedOld: 90 * day,
    }
    const made: Record<string, number> = {}
    for (const [label, age] of Object.entries(ages)) {
      for (const [side, endpoint] of [
        ['a', a.endpoint],
        ['b', b.endpoint],
      ] as const) {
        const delivery = await queueTestDelivery(endpoint)
        await db
          .from('webhook_deliveries')
          .where('id', delivery.id)
          .update({ created_at: new Date(Date.now() - age) })
        made[`${label}-${side}`] = delivery.id
      }
    }

    const job = new PruneWebhookDeliveriesJob()
    job.data = {}
    job.logger = { info: () => {} } as never
    await job.process()

    for (const [label, id] of Object.entries(made)) {
      const found = await WebhookDelivery.find(id)
      if (label.startsWith('kept')) assert.isNotNull(found, label)
      else assert.isNull(found, label)
    }
    assert.isNotNull(await WebhookEndpoint.find(a.endpoint.id))
  })
})
