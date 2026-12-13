import { randomUUID } from 'node:crypto'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { DateTime } from 'luxon'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import DeliverWebhookJob from '#app/jobs/deliver-webhook_job'
import type Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import {
  WEBHOOK_DELIVERY,
  WebhookDeliveryStatus,
  WebhookEvent,
  WebhookFailure,
} from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'
import { webhookAttemptsFor } from '#app/webhooks/services/webhook-failures'
import { buildWebhookBody, type WebhookDecisionRef } from '#app/webhooks/services/webhook-payload'
import env from '#start/env'

/*
 * How an event becomes deliveries: one row per endpoint, then one `DeliverWebhookJob` per row,
 * queued once the row is committed. Callers call it after their own write committed, never
 * inside a transaction, and it never fails their request: a delivery that cannot be queued is
 * left `failed` (`queue_unavailable`) for the owner to resend, and logged by its id only.
 */

type ProjectRef = Pick<Project, 'id' | 'userId'>

/** What an event is about, beyond its project. */
type EventSubject = { decision?: WebhookDecisionRef }

/** Stores one delivery of `event` to `endpoint`, its body built now and never changed after. */
async function createDelivery(
  endpoint: WebhookEndpoint,
  event: WebhookEvent,
  subject: EventSubject,
  client?: TransactionClientContract,
): Promise<WebhookDelivery> {
  const uuid = randomUUID()
  return WebhookDelivery.create(
    {
      webhookEndpointId: endpoint.id,
      uuid,
      event,
      body: buildWebhookBody({
        deliveryUuid: uuid,
        event,
        createdAt: new Date(),
        projectId: endpoint.projectId,
        decision: subject.decision,
        frontendUrl: env.get('FRONTEND_URL'),
      }),
      status: WebhookDeliveryStatus.Queued,
      failure: null,
      attempts: 0,
      lastStatusCode: null,
      durationMs: null,
    },
    { client },
  )
}

/** Queues a stored delivery; false (the delivery marked failed) when the queue cannot take it. */
export async function queueDelivery(delivery: WebhookDelivery): Promise<boolean> {
  try {
    await DeliverWebhookJob.dispatch({ deliveryId: delivery.id }).with(
      'attempts',
      webhookAttemptsFor(delivery.event),
    )
    return true
  } catch {
    logger.error({ deliveryId: delivery.id }, 'webhook delivery could not be queued')
    delivery.status = WebhookDeliveryStatus.Failed
    delivery.failure = WebhookFailure.QueueUnavailable
    await delivery.save()
    return false
  }
}

/**
 * Runs `write` under a lock on the endpoint's row, unless a delivery of the endpoint is still
 * being attempted (`queued` or `retrying`, changed less than `inFlightMaxMinutes` ago: a job lost
 * with Redis never blocks it for good): `busy` then. So one account keeps at most one delivery of
 * its own asking (Test, Resend) per endpoint in the shared `webhooks` queue.
 */
async function whileIdle(
  endpoint: WebhookEndpoint,
  write: (trx: TransactionClientContract) => Promise<WebhookDelivery>,
): Promise<WebhookDelivery | 'busy'> {
  return db.transaction(async (trx) => {
    await WebhookEndpoint.query({ client: trx }).where('id', endpoint.id).forUpdate().firstOrFail()
    const since = DateTime.now().minus({ minutes: WEBHOOK_DELIVERY.inFlightMaxMinutes })
    const inFlight = await WebhookDelivery.query({ client: trx })
      .where('webhookEndpointId', endpoint.id)
      .whereIn('status', [WebhookDeliveryStatus.Queued, WebhookDeliveryStatus.Retrying])
      .where('updatedAt', '>', since.toSQL() ?? '')
      .first()
    return inFlight ? 'busy' : write(trx)
  })
}

/**
 * The Test route: a `ping` to this endpoint, whatever it subscribed to, attempted once; `busy`
 * while a delivery of the endpoint is still being attempted.
 */
export async function sendPing(endpoint: WebhookEndpoint): Promise<WebhookDelivery | 'busy'> {
  const delivery = await whileIdle(endpoint, (trx) =>
    createDelivery(endpoint, WebhookEvent.Ping, {}, trx),
  )
  // Queued once the row is committed.
  if (delivery !== 'busy') await queueDelivery(delivery)
  return delivery
}

/**
 * The Resend route: the same delivery (same id, same body) attempted again from the start, each
 * attempt with a fresh timestamp and signature; `busy` while a delivery of the endpoint is still
 * being attempted.
 */
export async function resendDelivery(
  endpoint: WebhookEndpoint,
  delivery: WebhookDelivery,
): Promise<WebhookDelivery | 'busy'> {
  const reset = await whileIdle(endpoint, async (trx) => {
    delivery.useTransaction(trx)
    delivery.merge({
      status: WebhookDeliveryStatus.Queued,
      failure: null,
      attempts: 0,
      lastStatusCode: null,
      durationMs: null,
    })
    await delivery.save()
    return delivery
  })
  if (reset !== 'busy') await queueDelivery(reset)
  return reset
}

/**
 * Tells the project's active endpoints that subscribed to `event`, only while the
 * `architecture-agents` flag is on for the project's owner. Never throws: an error is logged
 * (the event and the project id only) and the caller goes on. Answers how many were queued.
 */
export async function emitWebhookEvent(
  event: Exclude<WebhookEvent, typeof WebhookEvent.Ping>,
  project: ProjectRef,
  subject: EventSubject = {},
): Promise<number> {
  try {
    const owner = await User.find(project.userId)
    if (!owner || !(await isFeatureEnabled(FeatureFlagKey.ArchitectureAgents, owner))) return 0
    const endpoints = await WebhookEndpoint.query()
      .where('projectId', project.id)
      .where('active', true)
      .whereRaw('events @> ?::jsonb', [JSON.stringify([event])])
      .orderBy('id', 'asc')
    let queued = 0
    for (const endpoint of endpoints) {
      const delivery = await createDelivery(endpoint, event, subject)
      if (await queueDelivery(delivery)) queued++
    }
    return queued
  } catch (error) {
    logger.error(
      { event, projectId: project.id, error: (error as Error).name },
      'webhook event not emitted',
    )
    return 0
  }
}
