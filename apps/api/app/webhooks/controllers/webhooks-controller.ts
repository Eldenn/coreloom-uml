import type { HttpContext } from '@adonisjs/core/http'
import { paginate } from '#app/shared/pagination/paginate'
import { WEBHOOK_BUSY, WEBHOOK_DISABLED, WEBHOOKS_FULL } from '#app/webhooks/constants/webhooks'
import WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'
import {
  serializeWebhook,
  serializeWebhookDelivery,
} from '#app/webhooks/serializers/webhook-serializer'
import {
  createWebhook,
  regenerateSecret,
  registrationProblem,
  scopeRefusal,
  updateWebhook,
  webhookScope,
} from '#app/webhooks/services/webhook-endpoints'
import { sendPing } from '#app/webhooks/services/webhook-events'
import {
  createWebhookInput,
  listWebhooksInput,
  updateWebhookInput,
} from '#app/webhooks/validators/webhooks-input'

/**
 * A project's outbound webhooks. Session only, behind the `architecture-agents` flag (404 while
 * off), 503 in production without `WEBHOOK_SECRETS_ENCRYPTION_KEYS`. The secret is answered by
 * `store` and `regenerateSecret` only, never by any other route.
 */
export default class WebhooksController {
  /** `GET /projects/:id/webhooks`, oldest first. */
  async index({ params, request, auth, response }: HttpContext) {
    const scope = await webhookScope(auth.getUserOrFail(), params.id)
    if ('refused' in scope) {
      const refusal = scopeRefusal(scope)
      return refusal.status === 503
        ? response.serviceUnavailable(refusal.body)
        : response.notFound(refusal.body)
    }
    const { page, perPage } = await request.validateUsing(listWebhooksInput)
    const query = WebhookEndpoint.query().where('projectId', scope.project.id).orderBy('id', 'asc')
    return response.ok(await paginate(query, { page, perPage }, serializeWebhook))
  }

  /** `POST /projects/:id/webhooks`: answers the secret, this once. */
  async store({ params, request, auth, response }: HttpContext) {
    const scope = await webhookScope(auth.getUserOrFail(), params.id)
    if ('refused' in scope) {
      const refusal = scopeRefusal(scope)
      return refusal.status === 503
        ? response.serviceUnavailable(refusal.body)
        : response.notFound(refusal.body)
    }
    const fields = await request.validateUsing(createWebhookInput)
    const refused = await registrationProblem(fields.url)
    if (refused) return response.unprocessableEntity(refused)

    const created = await createWebhook(scope.project, fields)
    if (created === 'full') return response.conflict(WEBHOOKS_FULL)
    return response.created({ webhook: serializeWebhook(created.endpoint), secret: created.secret })
  }

  /** `PATCH /projects/:id/webhooks/:webhookId` */
  async update({ params, request, auth, response }: HttpContext) {
    const scope = await webhookScope(auth.getUserOrFail(), params.id, params.webhookId)
    if ('refused' in scope || !scope.endpoint) {
      const refusal = scopeRefusal(scope)
      return refusal.status === 503
        ? response.serviceUnavailable(refusal.body)
        : response.notFound(refusal.body)
    }
    const fields = await request.validateUsing(updateWebhookInput)
    if (fields.url !== undefined) {
      const refused = await registrationProblem(fields.url)
      if (refused) return response.unprocessableEntity(refused)
    }
    return response.ok({ webhook: serializeWebhook(await updateWebhook(scope.endpoint, fields)) })
  }

  /** `DELETE /projects/:id/webhooks/:webhookId`, with its deliveries. */
  async destroy({ params, auth, response }: HttpContext) {
    const scope = await webhookScope(auth.getUserOrFail(), params.id, params.webhookId)
    if ('refused' in scope || !scope.endpoint) {
      const refusal = scopeRefusal(scope)
      return refusal.status === 503
        ? response.serviceUnavailable(refusal.body)
        : response.notFound(refusal.body)
    }
    await scope.endpoint.delete()
    return response.noContent()
  }

  /** `POST /projects/:id/webhooks/:webhookId/secret`: a new secret, answered this once. */
  async regenerateSecret({ params, auth, response }: HttpContext) {
    const scope = await webhookScope(auth.getUserOrFail(), params.id, params.webhookId)
    if ('refused' in scope || !scope.endpoint) {
      const refusal = scopeRefusal(scope)
      return refusal.status === 503
        ? response.serviceUnavailable(refusal.body)
        : response.notFound(refusal.body)
    }
    const secret = await regenerateSecret(scope.endpoint)
    return response.ok({ webhook: serializeWebhook(scope.endpoint), secret })
  }

  /** `POST /projects/:id/webhooks/:webhookId/ping`: queues a `ping` to this endpoint. */
  async ping({ params, auth, response }: HttpContext) {
    const scope = await webhookScope(auth.getUserOrFail(), params.id, params.webhookId)
    if ('refused' in scope || !scope.endpoint) {
      const refusal = scopeRefusal(scope)
      return refusal.status === 503
        ? response.serviceUnavailable(refusal.body)
        : response.notFound(refusal.body)
    }
    if (!scope.endpoint.active) return response.conflict(WEBHOOK_DISABLED)
    const delivery = await sendPing(scope.endpoint)
    if (delivery === 'busy') return response.conflict(WEBHOOK_BUSY)
    return response.accepted({ delivery: serializeWebhookDelivery(delivery) })
  }
}
