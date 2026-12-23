import { RESEARCH_DENIED_RANGES } from '#app/research/constants/research'

/** The queue `DeliverWebhookJob` runs on, listened to by the default `queue-worker`. */
export const WEBHOOKS_QUEUE = 'webhooks' as const

/**
 * The BullMQ id of the job of a delivery's send `send` (`webhook_deliveries.sends`): one job per
 * send, so a dispatch tried twice queues it once, and a Resend can withdraw the earlier send's.
 */
export const webhookJobId = (deliveryId: number, send: number) =>
  `webhook-delivery-${deliveryId}-${send}`

/**
 * First key of `pg_advisory_xact_lock(space, userId)`, the lock under which an account's
 * deliveries in flight are counted and new ones stored: events, Test and Resend of one account
 * take it one at a time, so together they never pass `WEBHOOK_LIMITS.inFlightPerAccount`. No
 * other code takes an advisory lock in this space.
 */
export const WEBHOOK_ACCOUNT_LOCK_SPACE = 246_001

/**
 * What an endpoint can be told. `ping` is sent by the Test route only, whatever the endpoint
 * subscribed to; the others go to the active endpoints that subscribed to them.
 * `proposal.created` and `proposal.settled` are emitted by `createProposal` and the review
 * services of `app/architecture-proposals/`, once their write committed.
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
  /** The admin deleted its job while it waited. */
  Cancelled: 'cancelled',
  /**
   * Not queued: the account already had `WEBHOOK_LIMITS.inFlightPerAccount` deliveries in flight.
   * Says nothing of the endpoint; resend it once some ended (Resend counts in the same cap).
   */
  AccountBusy: 'account_busy',
} as const
export type WebhookFailure = (typeof WebhookFailure)[keyof typeof WebhookFailure]

/**
 * Failures worth another attempt: the endpoint may answer later. A redirect is not one: it is as
 * good as permanent, and trying it again only multiplies the calls.
 */
export const RETRIED_WEBHOOK_FAILURES: ReadonlySet<WebhookFailure> = new Set([
  WebhookFailure.HttpStatus,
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
 * an endpoint disabled after `disableAfterFailures` deliveries in a row that ended failed. An
 * account has at most `inFlightPerAccount` deliveries in flight (`whereInFlight`), counted and
 * stored under the account's lock (`WEBHOOK_ACCOUNT_LOCK_SPACE`); an event past it is stored
 * `failed` (`account_busy`) and queues nothing, Test and Resend past it answer 409
 * (`WEBHOOK_ACCOUNT_BUSY`). The `webhooks` queue runs
 * 5 calls at once, 300 s of calls a minute; a delivery to an endpoint that never answers takes
 * 6 calls of 10 s over about 15 minutes, so 20 of them in flight hold about a quarter of the
 * queue: no account can delay the others' deliveries much, while 20 is 4 events at once to a
 * project's 5 endpoints, more than an owner reviewing proposals keeps in flight against
 * endpoints that answer.
 */
export const WEBHOOK_LIMITS = {
  perProject: 5,
  urlMaxLength: 2000,
  disableAfterFailures: 20,
  inFlightPerAccount: 20,
} as const

/**
 * How a delivery is made: `attempts` attempts (a ping gets `pingAttempts`), the n-th failure
 * retried after `backoffMs * 2^(n-1)` (30 s, 1 min, 2 min, 4 min, 8 min: about a quarter of an
 * hour in all), each call, the resolution of its host name included, given up after `timeoutMs`;
 * the resolution alone after `resolveTimeoutMs` (at registration too). The answer is read on
 * `answerMaxBytes` at most and thrown away. Test and Resend wait while a delivery of the same
 * endpoint is still `queued` or `retrying`, unless it has not moved for `inFlightMaxMinutes` (a
 * job lost with Redis). Queuing a delivery waits `queueTimeoutMs` at most: the shared Redis
 * connection retries forever and holds commands meanwhile, so without it a request that emits an
 * event would wait for Redis to come back. Deliveries are kept `retentionDays` days.
 */
export const WEBHOOK_DELIVERY = {
  attempts: 6,
  pingAttempts: 1,
  backoffMs: 30_000,
  timeoutMs: 10_000,
  resolveTimeoutMs: 3000,
  inFlightMaxMinutes: 30,
  queueTimeoutMs: 2000,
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
 * Creations, changes and secret regenerations (one budget for all three) one account may ask a
 * minute: each of the first two resolves a host name the owner typed.
 */
export const WEBHOOK_WRITES_PER_MINUTE = 30

/**
 * Host names refused before anything is resolved. The resolver asks DNS servers only (it never
 * reads `/etc/hosts`), so these names of this machine are refused by name: `localhost` and every
 * name under it (RFC 6761), and the loopback aliases `/etc/hosts` usually holds.
 */
export const WEBHOOK_DENIED_HOST_NAMES = [
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
] as const

/**
 * Why a URL is refused at registration. A name that does not resolve and one that resolves to a
 * private or reserved address answer the same reason and message, so the registration is no
 * oracle of internal names; the delivery log keeps the precise `WebhookFailure`.
 */
export const WebhookUrlRefusalReason = {
  InvalidUrl: 'invalid_url',
  AddressRefused: 'address_refused',
} as const
export type WebhookUrlRefusalReason =
  (typeof WebhookUrlRefusalReason)[keyof typeof WebhookUrlRefusalReason]
export const WEBHOOK_ADDRESS_REFUSED_MESSAGE =
  'The URL cannot be called: its host name must resolve, in time, to public addresses only.'

/**
 * The secret's prefix: `SECRET_PATTERNS` (`app/convention-evals/services/output-filter.ts`)
 * looks for `whsec_` and its 43 base64url characters, and scanners that know the prefix catch one
 * pasted where it should not be. 32 random bytes follow, in base64url.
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
 * (private and link-local networks, shared address space) plus this machine, `0.0.0.0/8`, IETF
 * protocol assignments (`192.0.0.0/24`), benchmarking (`198.18.0.0/15`), multicast and reserved
 * IPv4; in IPv6 the unspecified and loopback addresses, unique local, link-local, the deprecated
 * site-local (`fec0::/10`, still routed by some old networks), multicast,
 * discard-only (`100::/64`), documentation (`2001:db8::/32`), and every range that embeds or
 * routes to an IPv4 address: SIIT (`::ffff:0:0:0/96`), local NAT64 (`64:ff9b:1::/48`), 6to4
 * (`2002::/16`) and Teredo (`2001::/32`). A superset of `WATCH_DENIED_RANGES`. An IPv4-mapped
 * address (`::ffff:10.0.0.1`), the well-known NAT64 prefix (`64:ff9b::/96`) and the IPv4-compatible
 * form are read as the IPv4 address they carry (so a mapped public address stays callable);
 * `::ffff:0:0/96` is listed too for any spelling that reading misses.
 */
export const WEBHOOK_DENIED_RANGES = {
  ipv4: [
    ...RESEARCH_DENIED_RANGES,
    '0.0.0.0/8',
    '127.0.0.0/8',
    '192.0.0.0/24',
    '198.18.0.0/15',
    '224.0.0.0/3',
  ],
  ipv6: [
    '::/128',
    '::1/128',
    'fc00::/7',
    'fe80::/10',
    'fec0::/10',
    'ff00::/8',
    '::ffff:0:0/96',
    '::ffff:0:0:0/96',
    '64:ff9b:1::/48',
    '2002::/16',
    '2001::/32',
    '100::/64',
    '2001:db8::/32',
  ],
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
export const WEBHOOK_BUSY = {
  error: { message: 'A delivery of this webhook is still being attempted: wait for it to end.' },
} as const
/** Test and Resend past the account's deliveries in flight (`WEBHOOK_LIMITS.inFlightPerAccount`). */
export const WEBHOOK_ACCOUNT_BUSY = {
  error: {
    message: 'Too many deliveries of this account are still being attempted: wait for some to end.',
    reason: WebhookFailure.AccountBusy,
  },
} as const
export const WEBHOOK_SECRETS_UNAVAILABLE = {
  error: { message: 'Webhooks are not configured on this instance.' },
} as const
