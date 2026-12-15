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

/**
 * Why the API refused to send (Test or Resend) for the whole account, not for the endpoint:
 * `throttled`, the shared budget of ten a minute (429); `accountBusy`, the account already has as
 * many deliveries in flight as it may (`409 { error: { reason: 'account_busy' } }`, the only 409
 * that carries a reason). `null` for any other error, shown with the API's message.
 */
export type WebhookSendRefusal = 'throttled' | 'accountBusy'

export function webhookSendRefusal(error: unknown): WebhookSendRefusal | null {
  if (!(error instanceof TuyauError)) return null
  if (error.status === 429) return 'throttled'
  const body = error.response as { error?: { reason?: string } } | undefined
  return error.status === 409 && body?.error?.reason === 'account_busy' ? 'accountBusy' : null
}
