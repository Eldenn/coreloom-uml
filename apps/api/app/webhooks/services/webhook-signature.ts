import { createHmac } from 'node:crypto'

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
