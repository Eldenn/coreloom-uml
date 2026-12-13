import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import { WEBHOOK_DELIVERY, WEBHOOK_LIMITS, WebhookEvent } from '#app/webhooks/constants/webhooks'
import WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'

/**
 * How many attempts a delivery of `event` gets: one for a ping (the owner can send another, and
 * a ping retried for a quarter of an hour would only load the shared queue), else all of them.
 */
export function webhookAttemptsFor(event: WebhookEvent): number {
  return event === WebhookEvent.Ping ? WEBHOOK_DELIVERY.pingAttempts : WEBHOOK_DELIVERY.attempts
}

/*
 * The failure counter of an endpoint: a delivery that ends failed (after its last attempt, for a
 * failure in `COUNTED_WEBHOOK_FAILURES`) adds one, a delivered one sets it back to 0, and the
 * endpoint is disabled once it reaches `WEBHOOK_LIMITS.disableAfterFailures`. A disabled endpoint
 * gets no new delivery until the owner enables it again, which sets the counter back to 0.
 */

type CounterState = { consecutiveFailures: number; active: boolean }

/** The counter after one more failed delivery, and whether the endpoint must now be disabled. */
export function afterFailedDelivery(state: CounterState): {
  consecutiveFailures: number
  disable: boolean
} {
  const consecutiveFailures = state.consecutiveFailures + 1
  return {
    consecutiveFailures,
    disable: state.active && consecutiveFailures >= WEBHOOK_LIMITS.disableAfterFailures,
  }
}

/** Counts a failed delivery, under a lock on the endpoint; true when it disabled the endpoint. */
export async function recordFailedDelivery(endpointId: number): Promise<boolean> {
  return db.transaction(async (trx) => {
    const endpoint = await WebhookEndpoint.query({ client: trx })
      .where('id', endpointId)
      .forUpdate()
      .first()
    if (!endpoint) return false
    const next = afterFailedDelivery(endpoint)
    endpoint.consecutiveFailures = next.consecutiveFailures
    if (next.disable) {
      endpoint.active = false
      endpoint.disabledAt = DateTime.now()
    }
    await endpoint.useTransaction(trx).save()
    return next.disable
  })
}

/** A delivered delivery sets the counter back to 0. */
export async function recordDelivered(endpointId: number): Promise<void> {
  await WebhookEndpoint.query()
    .where('id', endpointId)
    .where('consecutiveFailures', '>', 0)
    .update({ consecutiveFailures: 0 })
}
