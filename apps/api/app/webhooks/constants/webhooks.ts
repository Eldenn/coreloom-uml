import { RESEARCH_DENIED_RANGES } from '#app/research/constants/research'

/** The queue `DeliverWebhookJob` runs on, listened to by the default `queue-worker`. */
export const WEBHOOKS_QUEUE = 'webhooks' as const

/**
 * What an endpoint can be told. `ping` is sent by the Test route only, whatever the endpoint
 * subscribed to; the others go to the active endpoints that subscribed to them.
 * `proposal.created` and `proposal.settled` are declared, emitted once proposals exist (#241).
 */
export const WebhookEvent = {
  Ping: 'ping',
  DecisionProposed: 'decision.proposed',
  DecisionReviewed: 'decision.reviewed',
  ProposalCreated: 'proposal.created',
  ProposalSettled: 'proposal.settled',
} as const
export type WebhookEvent = (typeof WebhookEvent)[keyof typeof WebhookEvent]

/** The events an endpoint may subscribe to: all but `ping`. */
export const WEBHOOK_SUBSCRIBABLE_EVENTS = [
  WebhookEvent.DecisionProposed,
  WebhookEvent.DecisionReviewed,
  WebhookEvent.ProposalCreated,
  WebhookEvent.ProposalSettled,
] as const
export type WebhookSubscribableEvent = (typeof WEBHOOK_SUBSCRIBABLE_EVENTS)[number]

/** What the owner did with a coding agent's proposal (`decision.reviewed`). */
export const WebhookReviewOutcome = {
  Kept: 'kept',
  Dismissed: 'dismissed',
} as const
export type WebhookReviewOutcome = (typeof WebhookReviewOutcome)[keyof typeof WebhookReviewOutcome]

/**
 * Where a delivery stands: `queued` until its first attempt, `retrying` between attempts,
 * `delivered` once an attempt was answered 2xx, `failed` once it can no longer be (its last
 * attempt failed, or it could not be attempted at all: see `WebhookFailure`).
 */
export const WebhookDeliveryStatus = {
  Queued: 'queued',
  Retrying: 'retrying',
  Delivered: 'delivered',
  Failed: 'failed',
} as const
export type WebhookDeliveryStatus =
  (typeof WebhookDeliveryStatus)[keyof typeof WebhookDeliveryStatus]
export const WEBHOOK_DELIVERY_STATUSES = Object.values(WebhookDeliveryStatus)

/** Why the last attempt of a delivery failed. Never holds a URL, a body or an answer. */
export const WebhookFailure = {
  /** Answered, but not 2xx (and not a redirect). */
  HttpStatus: 'http_status',
  /** Answered with a redirect, which is never followed. */
  Redirect: 'redirect',
  /** No answer within `WEBHOOK_DELIVERY.timeoutMs`. */
  Timeout: 'timeout',
  /** The name did not resolve, or the connection or TLS failed. */
  Network: 'network',
  /** The URL is not one a webhook may call (scheme, credentials, fragment, length). */
  InvalidUrl: 'invalid_url',
  /** The host name resolves to an address in `WEBHOOK_DENIED_RANGES`. */
  DeniedAddress: 'denied_address',
  /** This instance cannot open the secret (`WEBHOOK_SECRETS_ENCRYPTION_KEYS` missing). */
  SecretsUnavailable: 'secrets_unavailable',
  /** The secret no longer opens (another key, a ciphertext moved): regenerate it. */
  SecretUnreadable: 'secret_unreadable',
  /** The endpoint was disabled or deleted before the delivery was attempted. */
  EndpointDisabled: 'endpoint_disabled',
  /** The delivery could not be queued: resend it. */
  QueueUnavailable: 'queue_unavailable',
} as const
export type WebhookFailure = (typeof WebhookFailure)[keyof typeof WebhookFailure]

/** Failures worth another attempt: the endpoint may answer later. */
export const RETRIED_WEBHOOK_FAILURES: ReadonlySet<WebhookFailure> = new Set([
  WebhookFailure.HttpStatus,
  WebhookFailure.Redirect,
  WebhookFailure.Timeout,
  WebhookFailure.Network,
])

/** Failures that say something of the endpoint: they count toward disabling it. */
export const COUNTED_WEBHOOK_FAILURES: ReadonlySet<WebhookFailure> = new Set([
  WebhookFailure.HttpStatus,
  WebhookFailure.Redirect,
  WebhookFailure.Timeout,
  WebhookFailure.Network,
  WebhookFailure.InvalidUrl,
  WebhookFailure.DeniedAddress,
])

/**
 * Bounds of the endpoints: at most `perProject` per project, a URL of `urlMaxLength` at most, and
 * an endpoint disabled after `disableAfterFailures` deliveries in a row that ended failed.
 */
export const WEBHOOK_LIMITS = {
  perProject: 5,
  urlMaxLength: 2000,
  disableAfterFailures: 20,
} as const

/**
 * How a delivery is made: `attempts` attempts, the n-th failure retried after
 * `backoffMs * 2^(n-1)` (30 s, 1 min, 2 min, 4 min, 8 min: about a quarter of an hour in all),
 * each call given up after `timeoutMs`, the answer read on `answerMaxBytes` at most and thrown
 * away. Deliveries are kept `retentionDays` days.
 */
export const WEBHOOK_DELIVERY = {
  attempts: 6,
  backoffMs: 30_000,
  timeoutMs: 10_000,
  answerMaxBytes: 4096,
  retentionDays: 30,
} as const

/** The daily prune of the deliveries past `WEBHOOK_DELIVERY.retentionDays` (04:30 UTC). */
export const WEBHOOK_PRUNE_SCHEDULE = {
  key: 'webhook-deliveries-prune',
  pattern: '30 4 * * *',
} as const

/** Pings and resends (one budget for both) one account may ask a minute. */
export const WEBHOOK_TESTS_PER_MINUTE = 10

/**
 * The secret's prefix: a scanner that knows it (as GitHub's or `SECRET_PATTERNS`-like ones do
 * for `whsec_`) catches one pasted where it should not be. 32 random bytes follow, in base64url.
 */
export const WEBHOOK_SECRET_PREFIX = 'whsec_'
export const WEBHOOK_SECRET_BYTES = 32

/** The encryption purpose of a secret, followed by its owner and its endpoint. */
export const WEBHOOK_SECRET_PURPOSE = 'webhook-secret'

/** The request's headers. */
export const WebhookHeader = {
  Event: 'x-coreloom-event',
  Delivery: 'x-coreloom-delivery',
  Timestamp: 'x-coreloom-timestamp',
  Signature: 'x-coreloom-signature',
} as const
export const WEBHOOK_USER_AGENT = 'coreloom-uml-webhooks'

/**
 * Addresses a webhook never calls, whatever its name resolves to: `RESEARCH_DENIED_RANGES`
 * (private and link-local networks, shared address space) plus this machine, `0.0.0.0/8`,
 * multicast and reserved IPv4, and their IPv6 counterparts (unspecified, loopback, unique local,
 * link-local, multicast). The same set as `WATCH_DENIED_RANGES`; an IPv4-mapped IPv6 address
 * (`::ffff:10.0.0.1`) is read as the IPv4 address it maps.
 */
export const WEBHOOK_DENIED_RANGES = {
  ipv4: [...RESEARCH_DENIED_RANGES, '0.0.0.0/8', '127.0.0.0/8', '224.0.0.0/3'],
  ipv6: ['::/128', '::1/128', 'fc00::/7', 'fe80::/10', 'ff00::/8'],
} as const

export const WEBHOOK_NOT_FOUND = { error: { message: 'Not found' } } as const
export const WEBHOOKS_FULL = {
  error: { message: `A project holds at most ${WEBHOOK_LIMITS.perProject} webhooks.` },
} as const
export const WEBHOOK_DISABLED = {
  error: { message: 'This webhook is disabled: enable it first.' },
} as const
export const WEBHOOK_DELIVERY_IN_PROGRESS = {
  error: { message: 'This delivery is still being attempted.' },
} as const
export const WEBHOOK_SECRETS_UNAVAILABLE = {
  error: { message: 'Webhooks are not configured on this instance.' },
} as const
