import { randomUUID } from 'node:crypto'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { DateTime } from 'luxon'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import DeliverWebhookJob from '#app/jobs/deliver-webhook_job'
import type Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import {
  WEBHOOK_DELIVERY,
  WEBHOOK_LIMITS,
  WebhookDeliveryStatus,
  WebhookEvent,
  WebhookFailure,
} from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'
import { TIMED_OUT, within } from '#app/webhooks/services/webhook-address'
import { webhookAttemptsFor } from '#app/webhooks/services/webhook-failures'
import {
  buildWebhookBody,
  type WebhookDecisionRef,
  type WebhookProposalRef,
} from '#app/webhooks/services/webhook-payload'
import env from '#start/env'

/*
 * How an event becomes deliveries: one row per endpoint, then one `DeliverWebhookJob` per row,
 * queued once the row is committed. Callers call it after their own write committed, never
 * inside a transaction, and it never fails their request: a delivery that cannot be queued is
 * left `failed` (`queue_unavailable`) for the owner to resend, and logged by its id only; one
 * past the account's cap of deliveries in flight is stored `failed` (`account_busy`) unqueued.
 */

type ProjectRef = Pick<Project, 'id' | 'userId'>

/** What an event is about, beyond its project. */
type EventSubject = { decision?: WebhookDecisionRef; proposal?: WebhookProposalRef }

/**
 * Stores one delivery of `event` to `endpoint`, its body built now and never changed after:
 * `queued`, or `failed` with `failure` when it is not to be queued at all.
 */
async function createDelivery(
  endpoint: WebhookEndpoint,
  event: WebhookEvent,
  subject: EventSubject,
  { client, failure }: { client?: TransactionClientContract; failure?: WebhookFailure } = {},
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
        proposal: subject.proposal,
        frontendUrl: env.get('FRONTEND_URL'),
      }),
      status: failure ? WebhookDeliveryStatus.Failed : WebhookDeliveryStatus.Queued,
      failure: failure ?? null,
      attempts: 0,
      lastStatusCode: null,
      durationMs: null,
    },
    { client },
  )
}

/**
 * Queues a stored delivery; false (the delivery marked failed) when the queue cannot take it
 * within `WEBHOOK_DELIVERY.queueTimeoutMs`. A job that reaches Redis after that finds the
 * delivery failed and sends nothing; if the owner resent it meanwhile, it may be sent twice
 * under the same `X-Coreloom-Delivery`, as a retry after a timeout already can be.
 */
export async function queueDelivery(delivery: WebhookDelivery): Promise<boolean> {
  try {
    const dispatched = await within(
      Promise.resolve(
        DeliverWebhookJob.dispatch({ deliveryId: delivery.id }).with(
          'attempts',
          webhookAttemptsFor(delivery.event),
        ),
      ),
      WEBHOOK_DELIVERY.queueTimeoutMs,
    )
    if (dispatched !== TIMED_OUT) return true
    logger.error(
      { deliveryId: delivery.id, timedOut: true },
      'webhook delivery could not be queued',
    )
  } catch {
    logger.error({ deliveryId: delivery.id }, 'webhook delivery could not be queued')
  }
  delivery.status = WebhookDeliveryStatus.Failed
  delivery.failure = WebhookFailure.QueueUnavailable
  await delivery.save()
  return false
}

/**
 * Narrows `query` to the deliveries still being attempted: `queued` or `retrying`, and changed
 * less than `WEBHOOK_DELIVERY.inFlightMaxMinutes` ago, so a delivery whose job was lost with
 * Redis stops counting instead of blocking for good. The one reading of "in flight" (Test,
 * Resend, the account's cap).
 */
export function whereInFlight(
  query: ModelQueryBuilderContract<typeof WebhookDelivery>,
): ModelQueryBuilderContract<typeof WebhookDelivery> {
  const since = DateTime.now().minus({ minutes: WEBHOOK_DELIVERY.inFlightMaxMinutes })
  return query
    .whereIn('status', [WebhookDeliveryStatus.Queued, WebhookDeliveryStatus.Retrying])
    .where('updatedAt', '>', since.toSQL() ?? '')
}

/**
 * Runs `write` under a lock on the endpoint's row, unless a delivery of the endpoint is still in
 * flight (`whereInFlight`): `in_progress` when that is `own` (the delivery being resent), else
 * `busy`. So one account keeps at most one delivery of its own asking (Test, Resend) per
 * endpoint in the shared `webhooks` queue.
 */
async function whileIdle(
  endpoint: WebhookEndpoint,
  write: (trx: TransactionClientContract) => Promise<WebhookDelivery>,
  own?: WebhookDelivery,
): Promise<WebhookDelivery | 'busy' | 'in_progress'> {
  return db.transaction(async (trx) => {
    await WebhookEndpoint.query({ client: trx }).where('id', endpoint.id).forUpdate().firstOrFail()
    const inFlight = await whereInFlight(
      WebhookDelivery.query({ client: trx }).where('webhookEndpointId', endpoint.id),
    )
      .select('id')
      .orderByRaw('(id = ?) desc', [own?.id ?? 0])
      .first()
    if (!inFlight) return write(trx)
    return inFlight.id === own?.id ? 'in_progress' : 'busy'
  })
}

/**
 * The Test route: a `ping` to this endpoint, whatever it subscribed to, attempted once; `busy`
 * while a delivery of the endpoint is still being attempted.
 */
export async function sendPing(endpoint: WebhookEndpoint): Promise<WebhookDelivery | 'busy'> {
  const delivery = await whileIdle(endpoint, (trx) =>
    createDelivery(endpoint, WebhookEvent.Ping, {}, { client: trx }),
  )
  // A new delivery is never the one in flight: anything in flight makes the endpoint busy.
  if (typeof delivery === 'string') return 'busy'
  // Queued once the row is committed.
  await queueDelivery(delivery)
  return delivery
}

/**
 * The Resend route: the same delivery (same id, same body) attempted again from the start, each
 * attempt with a fresh timestamp and signature; `in_progress` while that delivery is still in
 * flight, `busy` while another delivery of the endpoint is (`whereInFlight` both).
 */
export async function resendDelivery(
  endpoint: WebhookEndpoint,
  delivery: WebhookDelivery,
): Promise<WebhookDelivery | 'busy' | 'in_progress'> {
  const reset = await whileIdle(
    endpoint,
    async (trx) => {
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
    },
    delivery,
  )
  if (typeof reset !== 'string') await queueDelivery(reset)
  return reset
}

/** How many deliveries of the account's endpoints are in flight (`whereInFlight`). */
async function inFlightOfAccount(userId: number): Promise<number> {
  const counted = await whereInFlight(WebhookDelivery.query())
    .whereIn('webhookEndpointId', (endpoints) =>
      endpoints.from('webhook_endpoints').select('id').where('user_id', userId),
    )
    .count('* as total')
  return Number(counted[0].$extras.total)
}

/**
 * Tells the project's active endpoints that subscribed to `event`, only while the
 * `architecture-agents` flag is on for the project's owner. Once the owner's account has
 * `WEBHOOK_LIMITS.inFlightPerAccount` deliveries in flight, the next ones are stored `failed`
 * (`account_busy`) and queue nothing, so one account's events never fill the shared queue. The
 * count is read once, without a lock: two events at once may pass it by a few deliveries.
 * Never throws: an error is logged (the event and the project id only) and the caller goes on.
 * Answers how many were queued.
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
    if (!endpoints.length) return 0
    let room = WEBHOOK_LIMITS.inFlightPerAccount - (await inFlightOfAccount(owner.id))
    let queued = 0
    let refused = 0
    // Once the queue failed to take one, the others are not tried: each would wait as long.
    let queueDown = false
    for (const endpoint of endpoints) {
      if (room <= 0) {
        await createDelivery(endpoint, event, subject, { failure: WebhookFailure.AccountBusy })
        refused++
        continue
      }
      if (queueDown) {
        await createDelivery(endpoint, event, subject, {
          failure: WebhookFailure.QueueUnavailable,
        })
        continue
      }
      room--
      const delivery = await createDelivery(endpoint, event, subject)
      if (await queueDelivery(delivery)) queued++
      else queueDown = true
    }
    if (refused) {
      logger.warn(
        { event, projectId: project.id, refused },
        'webhook deliveries not queued: too many in flight for the account',
      )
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
