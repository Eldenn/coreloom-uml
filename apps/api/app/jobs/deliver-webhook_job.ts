import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { Job } from '@nemoventures/adonis-jobs'
import queue from '@nemoventures/adonis-jobs/services/main'
import type { BullJobsOptions } from '@nemoventures/adonis-jobs/types'
import {
  COUNTED_WEBHOOK_FAILURES,
  RETRIED_WEBHOOK_FAILURES,
  WEBHOOK_DELIVERY,
  WEBHOOKS_QUEUE,
  WebhookDeliveryStatus,
  WebhookFailure,
} from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import {
  recordDelivered,
  recordFailedDelivery,
  webhookAttemptsFor,
} from '#app/webhooks/services/webhook-failures'
import { openWebhookSecret, webhookSecretsAvailable } from '#app/webhooks/services/webhook-secrets'
import WebhookSender from '#app/webhooks/services/webhook-sender'
import { webhookRequestHeaders } from '#app/webhooks/services/webhook-signature'

/**
 * Sends one send of a delivery to its endpoint (`emitWebhookEvent`, the Test and Resend routes).
 * Its data is the delivery's id and the send number (`webhook_deliveries.sends`), nothing else;
 * its BullMQ id is `webhookJobId(deliveryId, send)`. The secret is opened here, in `process()`,
 * signs this attempt (`X-Coreloom-Signature` over a fresh timestamp and the stored body) and goes
 * nowhere else. `WebhookSender` checks the URL again and calls the address it checked. Every
 * write is conditional (`write`): only while the row is still this send's and not settled, so a
 * job left by an earlier send (a Resend came after it), or one that reached Redis after the
 * delivery was failed for want of a queue, writes nothing and counts nothing against the
 * endpoint. An attempt that fails with a failure worth retrying throws, so BullMQ tries again
 * (`WEBHOOK_DELIVERY.attempts`, exponential backoff); the last one, or one that can never
 * succeed, ends the delivery `failed` and counts it against the endpoint (`recordFailedDelivery`,
 * which disables it after `WEBHOOK_LIMITS.disableAfterFailures` in a row). Logs hold ids, the
 * event, attempt numbers, a status code and a duration: never the URL, the secret, the
 * signature, the body or the answer.
 */
export type DeliverWebhookJobData = {
  deliveryId: number
  send: number
}

/** Thrown to have BullMQ retry: says which attempt failed and why, nothing of the call. */
class DeliveryAttemptError extends Error {}

/** What an attempt writes on the delivery's row. */
type Outcome = {
  status: WebhookDeliveryStatus
  failure: WebhookFailure | null
  measured?: { attempts: number; lastStatusCode: number | null; durationMs: number | null }
}

export default class DeliverWebhookJob extends Job<DeliverWebhookJobData, void> {
  static defaultQueue = WEBHOOKS_QUEUE

  static options: BullJobsOptions = {
    attempts: WEBHOOK_DELIVERY.attempts,
    backoff: { type: 'exponential', delay: WEBHOOK_DELIVERY.backoffMs },
    removeOnComplete: 100,
    removeOnFail: 100,
  }

  /** Takes a job out of the queue by its id while it is still waiting there (Resend). */
  static async withdraw(jobId: string): Promise<void> {
    await queue.useQueue(WEBHOOKS_QUEUE).remove(jobId)
  }

  async process(): Promise<void> {
    const delivery = await WebhookDelivery.query()
      .where('id', this.data.deliveryId)
      .preload('endpoint')
      .first()
    // Deleted meanwhile (with its endpoint, or pruned), resent since (a later send's job runs
    // it now), or already settled: nothing to do.
    if (!delivery || delivery.sends !== this.data.send) return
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
    // The event decides, not only the queued job's options: a ping is never retried.
    const maxAttempts = Math.min(
      this.job?.opts?.attempts ?? WEBHOOK_DELIVERY.attempts,
      webhookAttemptsFor(delivery.event),
    )
    const timestamp = Math.floor(Date.now() / 1000)
    const sender = await app.container.make(WebhookSender)
    const result = await sender.send({
      url: endpoint.url,
      body: delivery.body,
      headers: webhookRequestHeaders({
        event: delivery.event,
        deliveryUuid: delivery.uuid,
        timestamp,
        body: delivery.body,
        secret,
      }),
    })

    const measured = {
      attempts: delivery.attempts + 1,
      lastStatusCode: result.statusCode,
      durationMs: result.durationMs,
    }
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
      const written = await this.write(delivery.id, {
        status: WebhookDeliveryStatus.Delivered,
        failure: null,
        measured,
      })
      if (written) await recordDelivered(endpoint.id)
      this.logger.info({ ...logged, written }, 'webhook delivered')
      return
    }

    const retried = RETRIED_WEBHOOK_FAILURES.has(result.failure) && attempt < maxAttempts
    if (retried) {
      const written = await this.write(delivery.id, {
        status: WebhookDeliveryStatus.Retrying,
        failure: result.failure,
        measured,
      })
      this.logger.warn({ ...logged, failure: result.failure, written }, 'webhook attempt failed')
      // Superseded meanwhile (resent, or failed for want of a queue): no attempt after this one.
      if (!written) return
      throw new DeliveryAttemptError(`Webhook attempt ${attempt} failed: ${result.failure}`)
    }

    const written = await this.write(delivery.id, {
      status: WebhookDeliveryStatus.Failed,
      failure: result.failure,
      measured,
    })
    const disabled =
      written && COUNTED_WEBHOOK_FAILURES.has(result.failure)
        ? await recordFailedDelivery(endpoint.id)
        : false
    this.logger.warn(
      { ...logged, failure: result.failure, written, disabled },
      'webhook delivery failed',
    )
  }

  /**
   * Writes `outcome` on the delivery's row, only while it is still this job's send and not
   * settled (`queued` or `retrying`, as this job or its route left it). False when something
   * else wrote it since (a Resend, a delivery failed for want of a queue): the caller then counts
   * nothing against the endpoint and stops.
   */
  private async write(deliveryId: number, outcome: Outcome): Promise<boolean> {
    const { measured } = outcome
    const updated = await db
      .from('webhook_deliveries')
      .where('id', deliveryId)
      .where('sends', this.data.send)
      .whereIn('status', [WebhookDeliveryStatus.Queued, WebhookDeliveryStatus.Retrying])
      .update(
        {
          status: outcome.status,
          failure: outcome.failure,
          ...(measured && {
            attempts: measured.attempts,
            last_status_code: measured.lastStatusCode,
            duration_ms: measured.durationMs,
          }),
          updated_at: new Date(),
        },
        ['id'],
      )
    return updated.length > 0
  }

  /** Ends a delivery that cannot be attempted: no call, nothing counted against the endpoint. */
  private async settleFailed(delivery: WebhookDelivery, failure: WebhookFailure): Promise<void> {
    const written = await this.write(delivery.id, { status: WebhookDeliveryStatus.Failed, failure })
    this.logger.warn(
      { endpointId: delivery.webhookEndpointId, deliveryId: delivery.id, failure, written },
      'webhook delivery not attempted',
    )
  }
}
