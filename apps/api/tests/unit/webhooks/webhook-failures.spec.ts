import { test } from '@japa/runner'
import { WEBHOOK_LIMITS, WEBHOOK_SECRET_PREFIX } from '#app/webhooks/constants/webhooks'
import { afterFailedDelivery } from '#app/webhooks/services/webhook-failures'
import {
  generateWebhookSecret,
  secretPurpose,
  webhookSecretsProblem,
} from '#app/webhooks/services/webhook-secrets'

test.group('Webhooks - failure counter', () => {
  test('adds one per failed delivery and disables at the limit, once', ({ assert }) => {
    let state = { consecutiveFailures: 0, active: true }
    for (let failure = 1; failure < WEBHOOK_LIMITS.disableAfterFailures; failure++) {
      const next = afterFailedDelivery(state)
      assert.equal(next.consecutiveFailures, failure)
      assert.isFalse(next.disable)
      state = { ...state, consecutiveFailures: next.consecutiveFailures }
    }
    const last = afterFailedDelivery(state)
    assert.equal(last.consecutiveFailures, WEBHOOK_LIMITS.disableAfterFailures)
    assert.isTrue(last.disable)
    // Already disabled: counted, not disabled again.
    assert.isFalse(afterFailedDelivery({ consecutiveFailures: 25, active: false }).disable)
  })
})

test.group('Webhooks - secrets', () => {
  test('production needs WEBHOOK_SECRETS_ENCRYPTION_KEYS; other environments fall back', ({
    assert,
  }) => {
    assert.isString(webhookSecretsProblem('production', []))
    assert.isNull(webhookSecretsProblem('production', ['a-key']))
    assert.isNull(webhookSecretsProblem('development', []))
    assert.isNull(webhookSecretsProblem('test', []))
  })

  test('a secret is prefixed, random and long enough', ({ assert }) => {
    const first = generateWebhookSecret()
    const second = generateWebhookSecret()
    assert.isTrue(first.startsWith(WEBHOOK_SECRET_PREFIX))
    assert.match(first, /^whsec_[A-Za-z0-9_-]{43}$/)
    assert.notEqual(first, second)
  })

  test('is bound to its owner and its endpoint', ({ assert }) => {
    assert.equal(secretPurpose({ id: 4, userId: 9 }), 'webhook-secret:9:4')
    assert.notEqual(secretPurpose({ id: 4, userId: 9 }), secretPurpose({ id: 5, userId: 9 }))
  })
})
