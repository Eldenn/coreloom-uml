import { test } from '@japa/runner'
import { isUntracedOutgoingRequest } from '#app/shared/telemetry/untraced-requests'
import { webhookRequestHeaders } from '#app/webhooks/services/webhook-signature'

test.group('Telemetry - untraced outgoing requests', () => {
  test("a webhook's call makes no span", ({ assert }) => {
    const headers = webhookRequestHeaders({
      event: 'ping',
      deliveryUuid: '6f1c7a52-8f0e-4c55-9d7b-3d1b2a4c9e10',
      timestamp: 1765620000,
      body: '{}',
      secret: 'whsec_test',
    })
    assert.isTrue(isUntracedOutgoingRequest({ headers }))
    assert.isTrue(isUntracedOutgoingRequest({ headers: { 'User-Agent': 'coreloom-uml-webhooks' } }))
  })

  test('every other call is traced as before', ({ assert }) => {
    assert.isFalse(isUntracedOutgoingRequest({}))
    assert.isFalse(isUntracedOutgoingRequest({ headers: { 'user-agent': 'coreloom-uml-watch' } }))
    assert.isFalse(isUntracedOutgoingRequest({ headers: { accept: 'application/json' } }))
    assert.isFalse(
      isUntracedOutgoingRequest({ headers: ['user-agent', 'coreloom-uml-webhooks'] as never }),
    )
  })
})
