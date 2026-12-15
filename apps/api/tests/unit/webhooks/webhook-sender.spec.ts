import { test } from '@japa/runner'
import { WEBHOOK_DELIVERY, WebhookFailure } from '#app/webhooks/constants/webhooks'
import WebhookSender from '#app/webhooks/services/webhook-sender'
import { FakeWebhookResolver, localSender, localWebhookServer } from '#tests/helpers/webhooks'

const call = (port: number, path = '/hook') => ({
  url: `http://hooks.test:${port}${path}?token=abc`,
  body: '{"id":"x"}',
  headers: { 'content-type': 'application/json', 'x-coreloom-event': 'ping' },
})

test.group('Webhooks - sender', () => {
  test('posts the body to the checked address, keeping the host name in Host', async ({
    assert,
    cleanup,
  }) => {
    const server = await localWebhookServer((_req, res) => res.writeHead(204).end())
    cleanup(server.close)

    const result = await localSender().send(call(server.port))

    assert.isTrue(result.delivered)
    assert.equal(result.statusCode, 204)
    assert.lengthOf(server.received, 1)
    assert.equal(server.received[0].body, '{"id":"x"}')
    assert.equal(server.received[0].url, '/hook?token=abc')
    assert.equal(server.received[0].headers.host, `hooks.test:${server.port}`)
    assert.equal(server.received[0].headers['x-coreloom-event'], 'ping')
  })

  test('the production guard refuses the loopback address and calls nothing', async ({
    assert,
    cleanup,
  }) => {
    const server = await localWebhookServer((_req, res) => res.writeHead(200).end())
    cleanup(server.close)
    const resolver = new FakeWebhookResolver({ 'hooks.test': ['127.0.0.1'] })

    const result = await new WebhookSender({ resolver, requireHttps: false }).send(
      call(server.port),
    )

    assert.isFalse(result.delivered)
    if (!result.delivered) assert.equal(result.failure, WebhookFailure.DeniedAddress)
    assert.lengthOf(server.received, 0)
  })

  test('resolves the name again before each call', async ({ assert, cleanup }) => {
    const server = await localWebhookServer((_req, res) => res.writeHead(200).end())
    cleanup(server.close)
    const resolver = new FakeWebhookResolver({ 'hooks.test': ['127.0.0.1'] })
    const sender = localSender(resolver)

    assert.isTrue((await sender.send(call(server.port))).delivered)
    // The name now points to a private address: the next call is refused.
    resolver.set('hooks.test', ['10.0.0.8'])
    const second = await sender.send(call(server.port))

    assert.isFalse(second.delivered)
    if (!second.delivered) assert.equal(second.failure, WebhookFailure.DeniedAddress)
    assert.deepEqual(resolver.asked, ['hooks.test', 'hooks.test'])
    assert.lengthOf(server.received, 1)
  })

  test('never follows a redirect', async ({ assert, cleanup }) => {
    const target = await localWebhookServer((_req, res) => res.writeHead(200).end())
    cleanup(target.close)
    const server = await localWebhookServer((_req, res) =>
      res.writeHead(307, { location: `http://hooks.test:${target.port}/elsewhere` }).end(),
    )
    cleanup(server.close)

    const result = await localSender().send(call(server.port))

    assert.isFalse(result.delivered)
    if (!result.delivered) {
      assert.equal(result.failure, WebhookFailure.Redirect)
      assert.equal(result.statusCode, 307)
    }
    assert.lengthOf(target.received, 0)
  })

  test('reads at most 4 KB of the answer and does not wait for the rest', async ({
    assert,
    cleanup,
  }) => {
    const server = await localWebhookServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      // 64 KB, and the answer never ends.
      res.write('a'.repeat(64 * 1024))
    })
    cleanup(server.close)

    const started = Date.now()
    const result = await localSender().send(call(server.port))

    assert.isTrue(result.delivered)
    assert.equal(result.answerBytes, WEBHOOK_DELIVERY.answerMaxBytes)
    assert.isBelow(Date.now() - started, WEBHOOK_DELIVERY.timeoutMs)
  })

  test('an answer that is not 2xx is a failure with its status', async ({ assert, cleanup }) => {
    const server = await localWebhookServer((_req, res) => res.writeHead(500).end('broken'))
    cleanup(server.close)

    const result = await localSender().send(call(server.port))

    assert.isFalse(result.delivered)
    if (!result.delivered) {
      assert.equal(result.failure, WebhookFailure.HttpStatus)
      assert.equal(result.statusCode, 500)
    }
  })

  test('gives up a call with no answer in time', async ({ assert, cleanup }) => {
    const server = await localWebhookServer(() => {})
    cleanup(server.close)
    const resolver = new FakeWebhookResolver({ 'hooks.test': ['127.0.0.1'] })

    const result = await localSender(resolver, { timeoutMs: 200 }).send(call(server.port))

    assert.isFalse(result.delivered)
    if (!result.delivered) {
      assert.equal(result.failure, WebhookFailure.Timeout)
      assert.isNull(result.statusCode)
    }
  })

  test('the time spent resolving counts in the time limit of the call', async ({
    assert,
    cleanup,
  }) => {
    // Answers after 150 ms; the name resolves after 150 ms: 300 ms in all, for a limit of 250.
    const server = await localWebhookServer((_req, res) => {
      setTimeout(() => res.writeHead(200).end(), 150)
    })
    cleanup(server.close)
    const slowResolver = {
      resolve: () =>
        new Promise<{ address: string; family: number }[]>((resolve) =>
          setTimeout(() => resolve([{ address: '127.0.0.1', family: 4 }]), 150),
        ),
    }

    const started = Date.now()
    const result = await localSender(slowResolver, { timeoutMs: 250 }).send(call(server.port))

    assert.isFalse(result.delivered)
    if (!result.delivered) assert.equal(result.failure, WebhookFailure.Timeout)
    assert.isBelow(Date.now() - started, 290)
  })

  test('refuses http when https is required, before resolving anything', async ({ assert }) => {
    const resolver = new FakeWebhookResolver({ 'hooks.test': ['93.184.216.34'] })
    const result = await new WebhookSender({ resolver, requireHttps: true }).send(call(8080))

    assert.isFalse(result.delivered)
    if (!result.delivered) assert.equal(result.failure, WebhookFailure.InvalidUrl)
    assert.deepEqual(resolver.asked, [])
  })

  test('a connection refused is a network failure', async ({ assert }) => {
    const server = await localWebhookServer(() => {})
    const { port } = server
    await server.close()

    const result = await localSender().send(call(port))

    assert.isFalse(result.delivered)
    if (!result.delivered) assert.equal(result.failure, WebhookFailure.Network)
  })
})
