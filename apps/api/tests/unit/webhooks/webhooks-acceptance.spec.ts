import { test } from '@japa/runner'
import { WEBHOOK_DELIVERY, WebhookFailure } from '#app/webhooks/constants/webhooks'
import {
  isDeniedWebhookAddress,
  webhooksRequireHttps,
  webhookUrlProblem,
} from '#app/webhooks/services/webhook-address'
import WebhookSender from '#app/webhooks/services/webhook-sender'

/*
 * Acceptance specs of outbound webhooks (#246) that need no database: the edges of the denied
 * ranges, the https rule of production, and the 10 s bound of a call when the name never
 * resolves. Nothing here reaches a network or a DNS server.
 */

test.group('Webhooks acceptance - denied range edges', () => {
  test('denies both ends of every range of the ticket', ({ assert }) => {
    const denied = [
      ['10.0.0.0', '10.255.255.255'],
      ['172.16.0.0', '172.31.255.255'],
      ['192.168.0.0', '192.168.255.255'],
      ['169.254.0.0', '169.254.255.255'],
      ['100.64.0.0', '100.127.255.255'],
      ['127.0.0.0', '127.255.255.255'],
      ['0.0.0.0', '0.255.255.255'],
      ['::1', '::1'],
      ['fc00::', 'fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
      ['fe80::', 'febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
      ['fec0::', 'feff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
      ['::ffff:127.0.0.1', '::ffff:7f00:1'],
    ]
    for (const pair of denied) {
      for (const address of pair) assert.isTrue(isDeniedWebhookAddress(address), address)
    }
  })

  test('lets through the public neighbours of every range', ({ assert }) => {
    for (const address of [
      '9.255.255.255',
      '11.0.0.0',
      '172.15.255.255',
      '172.32.0.0',
      '192.167.255.255',
      '192.169.0.0',
      '169.253.255.255',
      '169.255.0.0',
      '100.63.255.255',
      '100.128.0.0',
      '126.255.255.255',
      '128.0.0.0',
      '1.0.0.0',
      '2001:4860:4860::8888',
      '::ffff:93.184.216.34',
    ]) {
      assert.isFalse(isDeniedWebhookAddress(address), address)
    }
  })
})

test.group('Webhooks acceptance - https in production', () => {
  test('production refuses http and accepts https; other environments take both', ({ assert }) => {
    const http = 'http://hooks.example.com/x'
    const https = 'https://hooks.example.com/x'
    const production = { requireHttps: webhooksRequireHttps('production') }
    const local = { requireHttps: webhooksRequireHttps('development') }

    const refused = webhookUrlProblem(http, production)
    assert.isFalse(refused.ok)
    if (!refused.ok) assert.equal(refused.failure, WebhookFailure.InvalidUrl)
    assert.isTrue(webhookUrlProblem(https, production).ok)
    assert.isTrue(webhookUrlProblem(http, local).ok)
    assert.isFalse(webhooksRequireHttps('test'))
    assert.isTrue(webhooksRequireHttps('production'))
  })
})

test.group('Webhooks acceptance - 10 s per call', () => {
  test('a name that never resolves still ends the call within its time limit', async ({
    assert,
  }) => {
    const timeoutMs = 200
    const sender = new WebhookSender({
      resolver: { resolve: () => new Promise(() => {}) },
      requireHttps: false,
      timeoutMs,
    })
    const guard = Symbol('still pending')
    let timer: NodeJS.Timeout | undefined
    const outcome = await Promise.race([
      sender.send({ url: 'http://hooks.test/hook', body: '{}', headers: {} }),
      new Promise<typeof guard>((resolve) => {
        timer = setTimeout(() => resolve(guard), timeoutMs * 10)
      }),
    ])
    clearTimeout(timer)

    assert.notStrictEqual(outcome, guard, 'the call was still pending long after its time limit')
    if (outcome !== guard) {
      assert.isFalse(outcome.delivered)
      if (!outcome.delivered) {
        assert.include([WebhookFailure.Timeout, WebhookFailure.Network], outcome.failure)
      }
    }
    assert.equal(WEBHOOK_DELIVERY.timeoutMs, 10_000)
  })
})
