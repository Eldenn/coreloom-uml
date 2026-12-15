import { randomUUID } from 'node:crypto'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { DateTime } from 'luxon'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import DeliverWebhookJob from '#app/jobs/deliver-webhook_job'
import type Project from '#app/projects/models/project'
import { TIMED_OUT, within } from '#app/shared/timing/within'
import User from '#app/users/models/user'
import {
  WEBHOOK_ACCOUNT_LOCK_SPACE,
  WEBHOOK_DELIVERY,
  WEBHOOK_LIMITS,
  WebhookDeliveryStatus,
  WebhookEvent,
  WebhookFailure,
  webhookJobId,
} from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'
import { webhookAttemptsFor } from '#app/webhooks/services/webhook-failures'
import {
  buildWebhookBody,
  type WebhookDecisionRef,
  type WebhookProposalRef,
} from '#app/webhooks/services/webhook-payload'
import env from '#start/env'

/*
 * How an event becomes deliveries: one row per endpoint, stored under the account's lock (so the
 * account's deliveries in flight never pass `WEBHOOK_LIMITS.inFlightPerAccount`), then one
 * `DeliverWebhookJob` per queued row, once the rows are committed. Callers call it after their
 * own write committed, never inside a transaction, and it never fails their request: a delivery
 * the queue cannot take is left `failed` (`queue_unavailable`) for the owner to resend, and
 * logged by its id only; one past the account's cap is stored `failed` (`account_busy`) unqueued.
 */

type ProjectRef = Pick<Project, 'id' | 'userId'>

/** What an event is about, beyond its project. */
type EventSubject = { decision?: WebhookDecisionRef; proposal?: WebhookProposalRef }

/** Why Test or Resend queued nothing, each a 409 of its own. */
export type SendRefusal = 'busy' | 'in_progress' | 'account_busy'

/**
 * Stores one delivery of `event` to `endpoint`, its body built now and never changed after:
 * `queued` (its first send), or `failed` with `failure` when it is not to be queued at all.
 */
async function createDelivery(
  endpoint: WebhookEndpoint,
  event: WebhookEvent,
  subject: EventSubject,
  { client, failure }: { client: TransactionClientContract; failure?: WebhookFailure },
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
      sends: failure ? 0 : 1,
      lastStatusCode: null,
      durationMs: null,
    },
    { client },
  )
}

/**
 * Ends a delivery that was not queued after all (`failure`), only while it is still the send it
 * was stored as and still `queued`: a job that got it meanwhile, or a later Resend, wins.
 */
async function failUnqueued(delivery: WebhookDelivery, failure: WebhookFailure): Promise<void> {
  const updated = await db
    .from('webhook_deliveries')
    .where('id', delivery.id)
    .where('sends', delivery.sends)
    .where('status', WebhookDeliveryStatus.Queued)
    .update({ status: WebhookDeliveryStatus.Failed, failure, updated_at: new Date() }, ['id'])
  if (updated.length) {
    delivery.status = WebhookDeliveryStatus.Failed
    delivery.failure = failure
  }
}

/**
 * Queues the current send of a stored delivery (job `webhookJobId(id, sends)`, data its id and
 * the send number); false (the delivery marked failed) when the queue cannot take it within
 * `WEBHOOK_DELIVERY.queueTimeoutMs`. A job that reaches Redis after that finds the delivery
 * failed and sends nothing, unless it read the row first: then it may send once, as a retry
 * after a timeout already can, and writes nothing back.
 */
export async function queueDelivery(delivery: WebhookDelivery): Promise<boolean> {
  try {
    const dispatched = await within(
      Promise.resolve(
        DeliverWebhookJob.dispatch({ deliveryId: delivery.id, send: delivery.sends })
          .with('attempts', webhookAttemptsFor(delivery.event))
          .with('jobId', webhookJobId(delivery.id, delivery.sends)),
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
  await failUnqueued(delivery, WebhookFailure.QueueUnavailable)
  return false
}

/**
 * Takes the job of an earlier send out of the queue, when it is still waiting there. Best
 * effort, within `queueTimeoutMs`: a job that stays (running, or Redis unreachable) finds
 * `sends` moved on and writes nothing.
 */
async function withdrawSend(deliveryId: number, send: number): Promise<void> {
  try {
    const withdrawn = await within(
      DeliverWebhookJob.withdraw(webhookJobId(deliveryId, send)),
      WEBHOOK_DELIVERY.queueTimeoutMs,
    )
    if (withdrawn === TIMED_OUT) {
      logger.warn({ deliveryId, send, timedOut: true }, 'earlier webhook send not withdrawn')
    }
  } catch {
    logger.warn({ deliveryId, send }, 'earlier webhook send not withdrawn')
  }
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

/** How many deliveries of the account's endpoints are in flight (`whereInFlight`). */
async function inFlightOfAccount(userId: number, client: QueryClientContract): Promise<number> {
  const counted = await whereInFlight(WebhookDelivery.query({ client }))
    .whereIn('webhookEndpointId', (endpoints) =>
      endpoints.from('webhook_endpoints').select('id').where('user_id', userId),
    )
    .count('* as total')
  return Number(counted[0].$extras.total)
}

/**
 * Runs `work` in a transaction holding the account's lock (`pg_advisory_xact_lock` in
 * `WEBHOOK_ACCOUNT_LOCK_SPACE`), given how many more deliveries the account may have in flight.
 * Every write that adds one (an event, Test, Resend) stores its rows in there, so two at once
 * never both see the same room. Keep it short: queue once it committed.
 */
async function underAccountLock<T>(
  userId: number,
  work: (trx: TransactionClientContract, room: number) => Promise<T>,
): Promise<T> {
  return db.transaction(async (trx) => {
    await trx.rawQuery('select pg_advisory_xact_lock(?, ?)', [WEBHOOK_ACCOUNT_LOCK_SPACE, userId])
    const room = WEBHOOK_LIMITS.inFlightPerAccount - (await inFlightOfAccount(userId, trx))
    return work(trx, room)
  })
}

/**
 * Runs `write` under the account's lock, then a lock on the endpoint's row (always in that
 * order), unless a delivery of the endpoint is still in flight (`in_progress` when that is `own`,
 * the delivery being resent, else `busy`) or the account has no room left (`account_busy`). So
 * one account keeps at most one delivery of its own asking per endpoint, and Test and Resend
 * count in the account's cap like events.
 */
async function whileIdle(
  endpoint: WebhookEndpoint,
  write: (trx: TransactionClientContract) => Promise<WebhookDelivery>,
  own?: WebhookDelivery,
): Promise<WebhookDelivery | SendRefusal> {
  return underAccountLock(endpoint.userId, async (trx, room) => {
    await WebhookEndpoint.query({ client: trx }).where('id', endpoint.id).forUpdate().firstOrFail()
    const inFlight = await whereInFlight(
      WebhookDelivery.query({ client: trx }).where('webhookEndpointId', endpoint.id),
    )
      .select('id')
      .orderByRaw('(id = ?) desc', [own?.id ?? 0])
      .first()
    if (inFlight) return inFlight.id === own?.id ? 'in_progress' : 'busy'
    if (room <= 0) return 'account_busy'
    return write(trx)
  })
}

/**
 * The Test route: a `ping` to this endpoint, whatever it subscribed to, attempted once; refused
 * while a delivery of the endpoint is in flight (`busy`: a new delivery is never the one in
 * flight) or the account has no room left (`account_busy`).
 */
export async function sendPing(
  endpoint: WebhookEndpoint,
): Promise<WebhookDelivery | Exclude<SendRefusal, 'in_progress'>> {
  const delivery = await whileIdle(endpoint, (trx) =>
    createDelivery(endpoint, WebhookEvent.Ping, {}, { client: trx }),
  )
  if (delivery === 'in_progress') return 'busy'
  if (typeof delivery === 'string') return delivery
  // Queued once the row is committed.
  await queueDelivery(delivery)
  return delivery
}

/**
 * The Resend route: the same delivery (same id, same body) attempted again from the start as a
 * new send (`sends` + 1, a job of its own), each attempt with a fresh timestamp and signature;
 * `in_progress` while that delivery is still in flight, `busy` while another delivery of the
 * endpoint is (`whereInFlight` both), `account_busy` past the account's cap. A delivery resent
 * after it stopped moving (its job lost, or waiting in a full queue) has its earlier send's job
 * withdrawn; one already running writes nothing back.
 */
export async function resendDelivery(
  endpoint: WebhookEndpoint,
  delivery: WebhookDelivery,
): Promise<WebhookDelivery | SendRefusal> {
  const earlier = { send: 0, inFlight: false }
  const reset = await whileIdle(
    endpoint,
    async (trx) => {
      // Read again under the locks: its job may have written it since the route read it.
      const fresh = await WebhookDelivery.query({ client: trx })
        .where('id', delivery.id)
        .forUpdate()
        .firstOrFail()
      earlier.send = fresh.sends
      earlier.inFlight =
        fresh.status === WebhookDeliveryStatus.Queued ||
        fresh.status === WebhookDeliveryStatus.Retrying
      fresh.merge({
        status: WebhookDeliveryStatus.Queued,
        failure: null,
        attempts: 0,
        sends: fresh.sends + 1,
        lastStatusCode: null,
        durationMs: null,
      })
      await fresh.save()
      return fresh
    },
    delivery,
  )
  if (typeof reset === 'string') return reset
  if (earlier.inFlight && earlier.send > 0) await withdrawSend(reset.id, earlier.send)
  await queueDelivery(reset)
  return reset
}

/**
 * Stores one delivery of `event` per endpoint of the account `userId`, in one short transaction
 * under the account's lock: `queued` while the account has room, `failed` (`account_busy`) past
 * it. Queues nothing: the caller queues the `queued` ones once this committed.
 */
export async function storeEventDeliveries(
  userId: number,
  endpoints: WebhookEndpoint[],
  event: Exclude<WebhookEvent, typeof WebhookEvent.Ping>,
  subject: EventSubject = {},
): Promise<WebhookDelivery[]> {
  return underAccountLock(userId, async (trx, room) => {
    const rows: WebhookDelivery[] = []
    let left = room
    for (const endpoint of endpoints) {
      const failure = left > 0 ? undefined : WebhookFailure.AccountBusy
      if (!failure) left--
      rows.push(await createDelivery(endpoint, event, subject, { client: trx, failure }))
    }
    return rows
  })
}

/**
 * Tells the project's active endpoints that subscribed to `event`, only while the
 * `architecture-agents` flag is on for the project's owner. Its rows are stored under the
 * account's lock: past `WEBHOOK_LIMITS.inFlightPerAccount` deliveries in flight, they are stored
 * `failed` (`account_busy`) and queue nothing, so one account's events never fill the shared
 * queue. Never throws: an error is logged (the event and the project id only) and the caller
 * goes on. Answers how many were queued.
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

    const stored = await storeEventDeliveries(owner.id, endpoints, event, subject)
    const toQueue = stored.filter((delivery) => delivery.status === WebhookDeliveryStatus.Queued)
    let queued = 0
    // Once the queue failed to take one, the others are not tried: each would wait as long.
    let queueDown = false
    for (const delivery of toQueue) {
      if (queueDown) await failUnqueued(delivery, WebhookFailure.QueueUnavailable)
      else if (await queueDelivery(delivery)) queued++
      else queueDown = true
    }
    const refused = stored.length - toQueue.length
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
