import type { HttpContext } from '@adonisjs/core/http'
import { paginate } from '#app/shared/pagination/paginate'
import {
  WEBHOOK_BUSY,
  WEBHOOK_DELIVERY_IN_PROGRESS,
  WEBHOOK_DISABLED,
  WEBHOOK_NOT_FOUND,
  WebhookDeliveryStatus,
} from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import { serializeWebhookDelivery } from '#app/webhooks/serializers/webhook-serializer'
import { scopeRefusal, webhookScope } from '#app/webhooks/services/webhook-endpoints'
import { resendDelivery } from '#app/webhooks/services/webhook-events'
import { listWebhookDeliveriesInput } from '#app/webhooks/validators/webhooks-input'

/**
 * The delivery log of an endpoint: how each call went, never its body or the answer. Same guards
 * as `WebhooksController`.
 */
export default class WebhookDeliveriesController {
  /** `GET /projects/:id/webhooks/:webhookId/deliveries`, newest first. */
  async index({ params, request, auth, response }: HttpContext) {
    const scope = await webhookScope(auth.getUserOrFail(), params.id, params.webhookId)
    if ('refused' in scope || !scope.endpoint) {
      const refusal = scopeRefusal(scope)
      return refusal.status === 503
        ? response.serviceUnavailable(refusal.body)
        : response.notFound(refusal.body)
    }
    const { page, perPage } = await request.validateUsing(listWebhookDeliveriesInput)
    const query = WebhookDelivery.query()
      .where('webhookEndpointId', scope.endpoint.id)
      .orderBy('id', 'desc')
    return response.ok(await paginate(query, { page, perPage }, serializeWebhookDelivery))
  }

  /**
   * `POST /projects/:id/webhooks/:webhookId/deliveries/:deliveryId/resend`: the same delivery
   * (same id, same body), attempted again with a fresh timestamp and signature. 409 while the
   * endpoint is disabled or the delivery is still being attempted.
   */
  async resend({ params, auth, response }: HttpContext) {
    const scope = await webhookScope(auth.getUserOrFail(), params.id, params.webhookId)
    if ('refused' in scope || !scope.endpoint) {
      const refusal = scopeRefusal(scope)
      return refusal.status === 503
        ? response.serviceUnavailable(refusal.body)
        : response.notFound(refusal.body)
    }
    const delivery = await WebhookDelivery.query()
      .where('id', params.deliveryId)
      .where('webhookEndpointId', scope.endpoint.id)
      .first()
    if (!delivery) return response.notFound(WEBHOOK_NOT_FOUND)
    if (!scope.endpoint.active) return response.conflict(WEBHOOK_DISABLED)
    if (
      delivery.status === WebhookDeliveryStatus.Queued ||
      delivery.status === WebhookDeliveryStatus.Retrying
    ) {
      return response.conflict(WEBHOOK_DELIVERY_IN_PROGRESS)
    }
    const resent = await resendDelivery(scope.endpoint, delivery)
    if (resent === 'busy') return response.conflict(WEBHOOK_BUSY)
    return response.accepted({ delivery: serializeWebhookDelivery(resent) })
  }
}
