// How the webhook routes refuse a request, read from a Tuyau error. Kept apart from the hooks
// (`webhooks.ts`, whose client reads `window`) so they run in Node unit tests.
import { TuyauError } from '@tuyau/core/client'

/**
 * Why the API refused a URL (`422 { error: { field: 'url', reason } }`): the API's
 * `WebhookUrlRefusalReason`, which the generated client does not carry. A host name that does not
 * resolve and one that resolves to a private address both read `address_refused`, so the form
 * never tells them apart.
 */
export type WebhookUrlRefusal = 'invalid_url' | 'address_refused'

const URL_REFUSALS: ReadonlySet<string> = new Set<WebhookUrlRefusal>([
  'invalid_url',
  'address_refused',
])

/** The refusal's reason, or `null` for any other error (shown with the API's message). */
export function webhookUrlRefusal(error: unknown): WebhookUrlRefusal | null {
  if (!(error instanceof TuyauError) || error.status !== 422) return null
  const body = error.response as { error?: { field?: string; reason?: string } } | undefined
  const reason = body?.error?.reason
  return body?.error?.field === 'url' && reason !== undefined && URL_REFUSALS.has(reason)
    ? (reason as WebhookUrlRefusal)
    : null
}

/** Test and Resend share a throttle of ten a minute per account. */
export const isThrottled = (error: unknown): boolean =>
  error instanceof TuyauError && error.status === 429
