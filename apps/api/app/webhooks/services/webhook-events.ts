import { randomUUID } from 'node:crypto'
import logger from '@adonisjs/core/services/logger'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import DeliverWebhookJob from '#app/jobs/deliver-webhook_job'
import type Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import {
  WebhookDeliveryStatus,
  WebhookEvent,
  WebhookFailure,
} from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'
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
): Promise<WebhookDelivery> {
  const uuid = randomUUID()
  return WebhookDelivery.create({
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
  })
}

/** Queues a stored delivery; false (the delivery marked failed) when the queue cannot take it. */
export async function queueDelivery(delivery: WebhookDelivery): Promise<boolean> {
  try {
    await DeliverWebhookJob.dispatch({ deliveryId: delivery.id })
    return true
  } catch {
    logger.error({ deliveryId: delivery.id }, 'webhook delivery could not be queued')
    delivery.status = WebhookDeliveryStatus.Failed
    delivery.failure = WebhookFailure.QueueUnavailable
    await delivery.save()
    return false
  }
}

/** The Test route: a `ping` to this endpoint, whatever it subscribed to. */
export async function sendPing(endpoint: WebhookEndpoint): Promise<WebhookDelivery> {
  const delivery = await createDelivery(endpoint, WebhookEvent.Ping, {})
  await queueDelivery(delivery)
  return delivery
}

/**
 * The Resend route: the same delivery (same id, same body) attempted again from the start, each
 * attempt with a fresh timestamp and signature.
 */
export async function resendDelivery(delivery: WebhookDelivery): Promise<WebhookDelivery> {
  delivery.merge({
    status: WebhookDeliveryStatus.Queued,
    failure: null,
    attempts: 0,
    lastStatusCode: null,
    durationMs: null,
  })
  await delivery.save()
  await queueDelivery(delivery)
  return delivery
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
