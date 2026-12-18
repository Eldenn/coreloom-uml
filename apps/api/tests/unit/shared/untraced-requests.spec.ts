import { test } from '@japa/runner'
import {
  isUntracedIncomingRequest,
  isUntracedOutgoingRequest,
} from '#app/shared/telemetry/untraced-requests'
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

test.group('Telemetry - untraced incoming requests', () => {
  test('the code panel makes no span, its query whatever it holds', ({ assert }) => {
    for (const url of [
      '/code-maps/12/source?path=apps%2Fapi%2Fsecret.ts&from=1&to=20',
      '/code-maps/12/source',
      '/code-maps/12/source/?path=a.ts',
      '//code-maps//12//source?path=a.ts',
      '/code-maps/12/source#x',
    ]) {
      assert.isTrue(isUntracedIncomingRequest({ url }), url)
    }
  })

  test('every other route is traced as before', ({ assert }) => {
    for (const url of [
      undefined,
      '/',
      '/code-maps/12',
      '/code-maps/12/graph?key=src%2Fa.ts',
      '/code-maps/12/source-files',
      '/projects/1/code-maps/source',
      '/health?path=/code-maps/12/source',
    ]) {
      assert.isFalse(isUntracedIncomingRequest({ url }), String(url))
    }
  })
})
