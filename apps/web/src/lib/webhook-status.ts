// A project's outbound webhooks, as pure functions: which events can be subscribed to and which
// are sent today, where an endpoint and a delivery stand, and why an action is not offered. Kept
// apart from the hooks (`webhooks.ts`) so they run in Node unit tests.
import type { client } from '@/lib/client'

export type Webhook = Awaited<ReturnType<typeof client.api.projects.webhooks.index>>['data'][number]
export type WebhookDelivery = Awaited<
  ReturnType<typeof client.api.projects.webhooks.deliveries.index>
>['data'][number]
export type WebhookSubscribableEvent = Webhook['events'][number]
export type WebhookEvent = WebhookDelivery['event']
export type WebhookDeliveryStatus = WebhookDelivery['status']
export type WebhookFailure = NonNullable<WebhookDelivery['failure']>

/** Same bounds as the API (`WEBHOOK_LIMITS`, `WEBHOOK_DELIVERY` in `app/webhooks/constants`). */
export const WEBHOOK_LIMITS = {
  perProject: 5,
  urlMaxLength: 2000,
  disableAfterFailures: 20,
  attempts: 6,
  retentionDays: 30,
  inFlightMaxMinutes: 30,
} as const

const MS_PER_MINUTE = 60_000

/**
 * The events an endpoint may subscribe to, in the order the form lists them. `ping` is not one:
 * it is what the Test button sends.
 */
export const WEBHOOK_EVENTS = [
  'decision.proposed',
  'decision.reviewed',
  'proposal.created',
  'proposal.settled',
] as const satisfies readonly WebhookSubscribableEvent[]

/** Declared by the API but sent by nothing yet: they arrive with architecture proposals (#241). */
const UPCOMING_EVENTS: ReadonlySet<WebhookSubscribableEvent> = new Set([
  'proposal.created',
  'proposal.settled',
])

export const isUpcomingEvent = (event: WebhookSubscribableEvent): boolean =>
  UPCOMING_EVENTS.has(event)

/** The subscribed events in the form's order, whatever order the API stored them in. */
export function orderedEvents(
  events: readonly WebhookSubscribableEvent[],
): WebhookSubscribableEvent[] {
  return WEBHOOK_EVENTS.filter((event) => events.includes(event))
}

/**
 * Where an endpoint stands: `active`; `failing` (active, but its last deliveries failed);
 * `auto_disabled` (switched off by the API after `disableAfterFailures` failures in a row);
 * `disabled` (switched off by its owner).
 */
export type WebhookState = 'active' | 'failing' | 'auto_disabled' | 'disabled'

export function webhookState(
  webhook: Pick<Webhook, 'active' | 'consecutiveFailures'>,
): WebhookState {
  if (webhook.active) return webhook.consecutiveFailures > 0 ? 'failing' : 'active'
  return webhook.consecutiveFailures >= WEBHOOK_LIMITS.disableAfterFailures
    ? 'auto_disabled'
    : 'disabled'
}

/** A delivery the worker has not settled yet: the log is read again while one is shown. */
export const isPendingDelivery = (status: WebhookDeliveryStatus): boolean =>
  status === 'queued' || status === 'retrying'

export type DeliveryTone = 'neutral' | 'warning' | 'success' | 'danger'

export function deliveryTone(status: WebhookDeliveryStatus): DeliveryTone {
  switch (status) {
    case 'queued':
      return 'neutral'
    case 'retrying':
      return 'warning'
    case 'delivered':
      return 'success'
    case 'failed':
      return 'danger'
  }
}

/** Why a delivery cannot be sent again, or `null` when it can (the API answers 409 otherwise). */
export type ResendBlock = 'endpoint_disabled' | 'pending' | null

/**
 * Whether a delivery still on its way has not moved for `inFlightMaxMinutes` (the API's
 * `WEBHOOK_DELIVERY.inFlightMaxMinutes`): its job was most likely lost, and it may be resent.
 */
export function isStalledDelivery(
  delivery: Pick<WebhookDelivery, 'status' | 'updatedAt'>,
  now: number = Date.now(),
): boolean {
  if (!isPendingDelivery(delivery.status)) return false
  const updatedAt = Date.parse(delivery.updatedAt)
  return (
    Number.isFinite(updatedAt) &&
    now - updatedAt >= WEBHOOK_LIMITS.inFlightMaxMinutes * MS_PER_MINUTE
  )
}

export function resendBlock(
  webhook: Pick<Webhook, 'active'>,
  delivery: Pick<WebhookDelivery, 'status' | 'updatedAt'>,
  now: number = Date.now(),
): ResendBlock {
  if (!webhook.active) return 'endpoint_disabled'
  if (isPendingDelivery(delivery.status) && !isStalledDelivery(delivery, now)) return 'pending'
  return null
}

/** Whether another endpoint may be added (the API answers 409 past `perProject`). */
export const canAddWebhook = (count: number): boolean => count < WEBHOOK_LIMITS.perProject
