import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { type AddressInfo, isIP } from 'node:net'
import type { Logger } from '@adonisjs/core/logger'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import DeliverWebhookJob from '#app/jobs/deliver-webhook_job'
import type Project from '#app/projects/models/project'
import {
  WEBHOOK_DELIVERY,
  WEBHOOK_SUBSCRIBABLE_EVENTS,
  WebhookDeliveryStatus,
  WebhookEvent,
  WebhookFailure,
} from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import type WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'
import {
  checkWebhookUrl,
  type ResolvedAddress,
  webhooksRequireHttps,
} from '#app/webhooks/services/webhook-address'
import { createWebhook, type WebhookFields } from '#app/webhooks/services/webhook-endpoints'
import { queueDelivery } from '#app/webhooks/services/webhook-events'
import { buildWebhookBody } from '#app/webhooks/services/webhook-payload'
import WebhookResolver from '#app/webhooks/services/webhook-resolver'
import WebhookSender, {
  type WebhookCall,
  type WebhookCallResult,
} from '#app/webhooks/services/webhook-sender'
import env from '#start/env'

/**
 * A resolver that never reaches a DNS server: each name answers the addresses it was given, an
 * unknown name answers none. `asked` lists the names asked, in order. Swap it in with
 * `app.container.swap(WebhookResolver, () => resolver)`.
 */
export class FakeWebhookResolver extends WebhookResolver {
  readonly asked: string[] = []
  readonly #names = new Map<string, string[]>()

  constructor(names: Record<string, string[]> = {}) {
    super()
    for (const [name, addresses] of Object.entries(names)) this.#names.set(name, addresses)
  }

  set(name: string, addresses: string[]) {
    this.#names.set(name, addresses)
  }

  override async resolve(host: string): Promise<ResolvedAddress[]> {
    this.asked.push(host)
    return (this.#names.get(host) ?? []).map((address) => ({ address, family: isIP(address) }))
  }
}

/** What one scripted answer of the fake sender is. */
export type FakeAnswer =
  | { status: number }
  | { failure: (typeof WebhookFailure)[keyof typeof WebhookFailure] }

/**
 * A sender that never opens a connection but keeps the real URL guard (`checkWebhookUrl`, with
 * the container's resolver unless given one): a refused URL fails as it would for real. Each
 * call it would make is recorded in `calls` and answered from `answers`, in order (the last one
 * repeats; 200 when none). Swap it in with `app.container.swap(WebhookSender, () => sender)`.
 */
export class FakeWebhookSender extends WebhookSender {
  readonly calls: WebhookCall[] = []
  answers: FakeAnswer[]

  constructor(
    answers: FakeAnswer[] = [{ status: 200 }],
    private readonly fakeResolver?: Pick<WebhookResolver, 'resolve'>,
  ) {
    super()
    this.answers = answers
  }

  override async send(call: WebhookCall): Promise<WebhookCallResult> {
    const resolver = this.fakeResolver ?? (await app.container.make(WebhookResolver))
    const checked = await checkWebhookUrl(call.url, {
      requireHttps: webhooksRequireHttps(),
      resolve: (host) => resolver.resolve(host),
    })
    if (!checked.ok) {
      return {
        delivered: false,
        failure: checked.failure,
        statusCode: null,
        durationMs: 0,
        answerBytes: 0,
      }
    }
    this.calls.push(call)
    const answer = this.answers[Math.min(this.calls.length - 1, this.answers.length - 1)] ?? {
      status: 200,
    }
    if ('failure' in answer) {
      return {
        delivered: false,
        failure: answer.failure,
        statusCode: null,
        durationMs: 1,
        answerBytes: 0,
      }
    }
    if (answer.status >= 200 && answer.status < 300) {
      return { delivered: true, statusCode: answer.status, durationMs: 1, answerBytes: 0 }
    }
    return {
      delivered: false,
      failure:
        answer.status >= 300 && answer.status < 400
          ? WebhookFailure.Redirect
          : WebhookFailure.HttpStatus,
      statusCode: answer.status,
      durationMs: 1,
      answerBytes: 0,
    }
  }
}

/**
 * Checks `X-Coreloom-Signature` as a receiver would, independently of the app's code: the hex
 * HMAC-SHA256 of `<timestamp>.<body>` keyed by the secret.
 */
export function verifyWebhookSignature(
  secret: string,
  timestamp: string,
  body: string,
  header: string | undefined,
): boolean {
  if (!header?.startsWith('sha256=')) return false
  const given = Buffer.from(header.slice('sha256='.length), 'hex')
  const expected = createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest()
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** One request a local server got. */
export type ReceivedRequest = { headers: IncomingMessage['headers']; body: string; url: string }

/**
 * A server on 127.0.0.1 answering with `handler`; `received` holds each request it got. Reach it
 * with `localSender()`, the real sender whose guard lets 127.0.0.1 alone through.
 */
export async function localWebhookServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
) {
  const received: ReceivedRequest[] = []
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      received.push({
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
        url: req.url ?? '',
      })
      handler(req, res)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const close = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections()
      server.close(() => resolve())
    })
  return { port, received, close }
}

/**
 * The real `WebhookSender` as the specs build it: the names given resolve as said (by default
 * `hooks.test` to 127.0.0.1), and 127.0.0.1 alone is let through the denied ranges.
 */
export function localSender(
  resolver: Pick<WebhookResolver, 'resolve'> = new FakeWebhookResolver({
    'hooks.test': ['127.0.0.1'],
  }),
  options: { timeoutMs?: number } = {},
) {
  return new WebhookSender({
    resolver,
    requireHttps: false,
    allowedAddresses: ['127.0.0.1'],
    ...options,
  })
}

/**
 * Replaces `job.dispatch` so nothing reaches Redis: `sent` holds each job's data, `options` the
 * options set on it with `.with(...)` (in the same order). With `fail`, dispatching throws; with
 * `hang`, it never settles, as with a Redis that does not answer. `job.withdraw`, when the job
 * has one, is replaced too: `withdrawn` holds the job ids it was given.
 */
export function stubDispatch(job: object, { fail = false, hang = false } = {}) {
  const sent: unknown[] = []
  const options: Record<string, unknown>[] = []
  const withdrawn: string[] = []
  const own = Object.getOwnPropertyDescriptor(job, 'dispatch')
  const ownWithdraw = Object.getOwnPropertyDescriptor(job, 'withdraw')
  if ('withdraw' in job) {
    Object.defineProperty(job, 'withdraw', {
      configurable: true,
      writable: true,
      value: async (jobId: string) => {
        withdrawn.push(jobId)
      },
    })
  }
  Object.defineProperty(job, 'dispatch', {
    configurable: true,
    writable: true,
    value: (data: unknown) => {
      const set: Record<string, unknown> = {}
      const dispatcher = {
        with(key: string, value: unknown) {
          set[key] = value
          return dispatcher
        },
        // biome-ignore lint/suspicious/noThenProperty: mirrors the library's thenable dispatcher.
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          if (fail)
            return Promise.reject(new Error('The queue cannot be reached')).then(resolve, reject)
          if (hang) return new Promise(() => {}).then(resolve, reject)
          sent.push(data)
          options.push(set)
          return Promise.resolve({ id: String(sent.length) }).then(resolve, reject)
        },
      }
      return dispatcher
    },
  })
  const restore = () => {
    if (own) Object.defineProperty(job, 'dispatch', own)
    else delete (job as Record<string, unknown>).dispatch
    if (ownWithdraw) Object.defineProperty(job, 'withdraw', ownWithdraw)
    else delete (job as Record<string, unknown>).withdraw
  }
  return { sent, options, withdrawn, restore }
}

/** One line `DeliverWebhookJob` logged. */
export type LoggedLine = { level: string; merge: Record<string, unknown>; message: string }

/** The send a delivery is at now (`webhook_deliveries.sends`), as its latest job carries it. */
async function currentSend(deliveryId: number): Promise<number> {
  const row = await db.from('webhook_deliveries').where('id', deliveryId).select('sends').first()
  return Number(row?.sends ?? 0)
}

/**
 * Runs `DeliverWebhookJob.process()` in the test process, as BullMQ's attempt `attemptsMade + 1`
 * of `WEBHOOK_DELIVERY.attempts`, for the send `send` (the delivery's current one when not
 * given). Answers what it logged and the error it threw (a retry), if any.
 */
export async function runDeliveryJob(deliveryId: number, attemptsMade = 0, send?: number) {
  const logs: LoggedLine[] = []
  const line = (level: string) => (merge: Record<string, unknown>, message: string) =>
    logs.push({ level, merge, message })
  const job = new DeliverWebhookJob()
  job.data = { deliveryId, send: send ?? (await currentSend(deliveryId)) }
  job.job = { attemptsMade, opts: { attempts: WEBHOOK_DELIVERY.attempts } } as never
  job.logger = { info: line('info'), warn: line('warn'), error: line('error') } as unknown as Logger
  try {
    await job.process()
    return { logs, error: null }
  } catch (error) {
    return { logs, error: error as Error }
  }
}

/** Runs the job's attempts one after another, as BullMQ would, until one does not throw. */
export async function runDeliveryToTheEnd(deliveryId: number) {
  const logs: LoggedLine[] = []
  for (let attemptsMade = 0; attemptsMade < WEBHOOK_DELIVERY.attempts; attemptsMade++) {
    const run = await runDeliveryJob(deliveryId, attemptsMade)
    logs.push(...run.logs)
    if (!run.error) break
  }
  return logs
}

/** An endpoint of `project` made through the service, with the secret its creation answered. */
export async function createTestWebhook(
  project: Project,
  fields: Partial<WebhookFields> = {},
): Promise<{ endpoint: WebhookEndpoint; secret: string }> {
  const created = await createWebhook(project, {
    url: 'https://hooks.example.com/coreloom',
    events: [...WEBHOOK_SUBSCRIBABLE_EVENTS],
    ...fields,
  })
  if (created === 'full') throw new Error('The project holds as many webhooks as it may')
  return created
}

/**
 * A delivery of `event` (`decision.proposed` by default) to `endpoint`, stored and queued as the
 * emitting service would, whatever else the endpoint has in flight: the job's specs run it
 * themselves. A `ping` is attempted once; any other event gets every attempt.
 */
export async function queueTestDelivery(
  endpoint: WebhookEndpoint,
  event: WebhookEvent = WebhookEvent.DecisionProposed,
): Promise<WebhookDelivery> {
  const uuid = randomUUID()
  const delivery = await WebhookDelivery.create({
    webhookEndpointId: endpoint.id,
    uuid,
    event,
    body: buildWebhookBody({
      deliveryUuid: uuid,
      event,
      createdAt: new Date(),
      projectId: endpoint.projectId,
      decision:
        event === WebhookEvent.Ping ? undefined : { id: 1, origin: 'agent', status: 'proposed' },
      frontendUrl: env.get('FRONTEND_URL'),
    }),
    status: WebhookDeliveryStatus.Queued,
    failure: null,
    attempts: 0,
    sends: 1,
    lastStatusCode: null,
    durationMs: null,
  })
  await queueDelivery(delivery)
  return delivery
}
