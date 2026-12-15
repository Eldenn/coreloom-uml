import type WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import type WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'
import type { WebhookDeliveryOutput, WebhookOutput } from '#app/webhooks/validators/webhooks-output'

/** Never reads `sealedSecret`: no answer holds the secret but the two that just made it. */
export function serializeWebhook(endpoint: WebhookEndpoint): WebhookOutput {
  return {
    id: endpoint.id,
    url: endpoint.url,
    events: endpoint.events,
    active: endpoint.active,
    consecutiveFailures: endpoint.consecutiveFailures,
    disabledAt: endpoint.disabledAt?.toISO() ?? null,
    createdAt: endpoint.createdAt.toISO() ?? '',
  }
}

export function serializeWebhookDelivery(delivery: WebhookDelivery): WebhookDeliveryOutput {
  return {
    id: delivery.id,
    uuid: delivery.uuid,
    event: delivery.event,
    status: delivery.status,
    failure: delivery.failure,
    attempts: delivery.attempts,
    lastStatusCode: delivery.lastStatusCode,
    durationMs: delivery.durationMs,
    createdAt: delivery.createdAt.toISO() ?? '',
    updatedAt: delivery.updatedAt.toISO() ?? '',
  }
}
