import { createHmac } from 'node:crypto'
import {
  WEBHOOK_USER_AGENT,
  type WebhookEvent,
  WebhookHeader,
} from '#app/webhooks/constants/webhooks'

/**
 * `X-Coreloom-Signature`: `sha256=` + the hex HMAC-SHA256, keyed by the endpoint's secret, of the
 * timestamp sent in `X-Coreloom-Timestamp` (unix seconds), a dot and the raw body. A receiver
 * computes the same over the bytes it got, compares in constant time and refuses an old timestamp,
 * as `verifyGithubSignature` does for GitHub's deliveries.
 */
export function webhookSignature(secret: string, timestamp: number, body: string): string {
  const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest('hex')
  return `sha256=${digest}`
}

/** What one attempt signs and says. */
export type WebhookAttempt = {
  event: WebhookEvent
  deliveryUuid: string
  timestamp: number
  body: string
  secret: string
}

/**
 * The headers of one attempt. Its User-Agent is `WEBHOOK_USER_AGENT`, which also keeps the call
 * out of the traces (`isUntracedOutgoingRequest`).
 */
export function webhookRequestHeaders(attempt: WebhookAttempt): Record<string, string> {
  return {
    'content-type': 'application/json',
    'user-agent': WEBHOOK_USER_AGENT,
    [WebhookHeader.Event]: attempt.event,
    [WebhookHeader.Delivery]: attempt.deliveryUuid,
    [WebhookHeader.Timestamp]: String(attempt.timestamp),
    [WebhookHeader.Signature]: webhookSignature(attempt.secret, attempt.timestamp, attempt.body),
  }
}
