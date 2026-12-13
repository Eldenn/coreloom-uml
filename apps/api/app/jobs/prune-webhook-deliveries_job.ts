import { Job } from '@nemoventures/adonis-jobs'
import type { BullJobsOptions } from '@nemoventures/adonis-jobs/types'
import { DateTime } from 'luxon'
import { WEBHOOK_DELIVERY } from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'

/**
 * Deletes the webhook deliveries older than `WEBHOOK_DELIVERY.retentionDays`: the delivery log
 * never outlives that. Runs on the default queue, scheduled daily by `node ace assistant:setup`.
 */
export type PruneWebhookDeliveriesJobData = Record<string, never>

export default class PruneWebhookDeliveriesJob extends Job<PruneWebhookDeliveriesJobData, void> {
  static options: BullJobsOptions = {
    attempts: 3,
    backoff: { type: 'exponential', delay: 60_000 },
  }

  async process(): Promise<void> {
    const cutoff = DateTime.now().minus({ days: WEBHOOK_DELIVERY.retentionDays })
    const deleted = await WebhookDelivery.query()
      .where('createdAt', '<', cutoff.toSQL() ?? '')
      .delete()
    this.logger.info({ count: Number(deleted[0] ?? 0) }, 'old webhook deliveries pruned')
  }
}
