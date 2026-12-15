import type { Paginated } from '#app/shared/pagination/paginate'
import type {
  WebhookDeliveryStatus,
  WebhookEvent,
  WebhookFailure,
  WebhookSubscribableEvent,
} from '#app/webhooks/constants/webhooks'

/** JSON shape of an endpoint. Its secret is never part of it. */
export type WebhookOutput = {
  id: number
  url: string
  events: WebhookSubscribableEvent[]
  active: boolean
  consecutiveFailures: number
  disabledAt: string | null
  createdAt: string
}

/**
 * Answered by the creation and the regeneration routes only: the secret, shown this once and
 * never again.
 */
export type WebhookWithSecretOutput = {
  webhook: WebhookOutput
  secret: string
}

/** Shape returned by `GET /projects/:id/webhooks`. */
export type WebhooksListOutput = Paginated<WebhookOutput>

/** JSON shape of a delivery, without its body or anything of the answer. */
export type WebhookDeliveryOutput = {
  id: number
  /** The `X-Coreloom-Delivery` header (and the body's `id`), kept when it is resent. */
  uuid: string
  event: WebhookEvent
  status: WebhookDeliveryStatus
  failure: WebhookFailure | null
  attempts: number
  lastStatusCode: number | null
  durationMs: number | null
  createdAt: string
  updatedAt: string
}

/** Shape returned by `GET /projects/:id/webhooks/:webhookId/deliveries`, newest first. */
export type WebhookDeliveriesListOutput = Paginated<WebhookDeliveryOutput>
