import app from '@adonisjs/core/services/app'
import { Job } from '@nemoventures/adonis-jobs'
import type { BullJobsOptions } from '@nemoventures/adonis-jobs/types'
import {
  COUNTED_WEBHOOK_FAILURES,
  RETRIED_WEBHOOK_FAILURES,
  WEBHOOK_DELIVERY,
  WEBHOOK_USER_AGENT,
  WEBHOOKS_QUEUE,
  WebhookDeliveryStatus,
  WebhookFailure,
  WebhookHeader,
} from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import { recordDelivered, recordFailedDelivery } from '#app/webhooks/services/webhook-failures'
import { openWebhookSecret, webhookSecretsAvailable } from '#app/webhooks/services/webhook-secrets'
import WebhookSender from '#app/webhooks/services/webhook-sender'
import { webhookSignature } from '#app/webhooks/services/webhook-signature'

/**
 * Sends one delivery to its endpoint (`emitWebhookEvent`, the Test and Resend routes). Its data
 * is the delivery's id, nothing else: the secret is opened here, in `process()`, signs this
 * attempt (`X-Coreloom-Signature` over a fresh timestamp and the stored body) and goes nowhere
 * else. `WebhookSender` checks the URL again and calls the address it checked. An attempt that
 * fails with a failure worth retrying throws, so BullMQ tries again (`WEBHOOK_DELIVERY.attempts`,
 * exponential backoff); the last one, or one that can never succeed, ends the delivery `failed`
 * and counts it against the endpoint (`recordFailedDelivery`, which disables it after
 * `WEBHOOK_LIMITS.disableAfterFailures` in a row). Logs hold ids, the event, attempt numbers, a
 * status code and a duration: never the URL, the secret, the signature, the body or the answer.
 */
export type DeliverWebhookJobData = {
  deliveryId: number
}

/** Thrown to have BullMQ retry: says which attempt failed and why, nothing of the call. */
class DeliveryAttemptError extends Error {}

export default class DeliverWebhookJob extends Job<DeliverWebhookJobData, void> {
  static defaultQueue = WEBHOOKS_QUEUE

  static options: BullJobsOptions = {
    attempts: WEBHOOK_DELIVERY.attempts,
    backoff: { type: 'exponential', delay: WEBHOOK_DELIVERY.backoffMs },
    removeOnComplete: 100,
    removeOnFail: 100,
  }

  async process(): Promise<void> {
    const delivery = await WebhookDelivery.query()
      .where('id', this.data.deliveryId)
      .preload('endpoint')
      .first()
    // Deleted meanwhile (with its endpoint, or pruned), or already settled: nothing to do.
    if (!delivery) return
    if (
      delivery.status === WebhookDeliveryStatus.Delivered ||
      delivery.status === WebhookDeliveryStatus.Failed
    ) {
      return
    }

    const endpoint = delivery.endpoint
    if (!endpoint.active) return this.settleFailed(delivery, WebhookFailure.EndpointDisabled)
    if (!webhookSecretsAvailable()) {
      return this.settleFailed(delivery, WebhookFailure.SecretsUnavailable)
    }
    const secret = openWebhookSecret(endpoint)
    if (secret === null) return this.settleFailed(delivery, WebhookFailure.SecretUnreadable)

    const attempt = (this.job?.attemptsMade ?? 0) + 1
    const maxAttempts = this.job?.opts?.attempts ?? WEBHOOK_DELIVERY.attempts
    const timestamp = Math.floor(Date.now() / 1000)
    const sender = await app.container.make(WebhookSender)
    const result = await sender.send({
      url: endpoint.url,
      body: delivery.body,
      headers: {
        'content-type': 'application/json',
        'user-agent': WEBHOOK_USER_AGENT,
        [WebhookHeader.Event]: delivery.event,
        [WebhookHeader.Delivery]: delivery.uuid,
        [WebhookHeader.Timestamp]: String(timestamp),
        [WebhookHeader.Signature]: webhookSignature(secret, timestamp, delivery.body),
      },
    })

    delivery.attempts += 1
    delivery.lastStatusCode = result.statusCode
    delivery.durationMs = result.durationMs
    const logged = {
      endpointId: endpoint.id,
      deliveryId: delivery.id,
      event: delivery.event,
      attempt,
      maxAttempts,
      statusCode: result.statusCode,
      durationMs: result.durationMs,
    }

    if (result.delivered) {
      delivery.status = WebhookDeliveryStatus.Delivered
      delivery.failure = null
      await delivery.save()
      await recordDelivered(endpoint.id)
      this.logger.info(logged, 'webhook delivered')
      return
    }

    delivery.failure = result.failure
    const retried = RETRIED_WEBHOOK_FAILURES.has(result.failure) && attempt < maxAttempts
    if (retried) {
      delivery.status = WebhookDeliveryStatus.Retrying
      await delivery.save()
      this.logger.warn({ ...logged, failure: result.failure }, 'webhook attempt failed')
      throw new DeliveryAttemptError(`Webhook attempt ${attempt} failed: ${result.failure}`)
    }

    delivery.status = WebhookDeliveryStatus.Failed
    await delivery.save()
    const disabled = COUNTED_WEBHOOK_FAILURES.has(result.failure)
      ? await recordFailedDelivery(endpoint.id)
      : false
    this.logger.warn({ ...logged, failure: result.failure, disabled }, 'webhook delivery failed')
  }

  /** Ends a delivery that cannot be attempted: no call, nothing counted against the endpoint. */
  private async settleFailed(delivery: WebhookDelivery, failure: WebhookFailure): Promise<void> {
    delivery.status = WebhookDeliveryStatus.Failed
    delivery.failure = failure
    await delivery.save()
    this.logger.warn(
      { endpointId: delivery.webhookEndpointId, deliveryId: delivery.id, failure },
      'webhook delivery not attempted',
    )
  }
}
