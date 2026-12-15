import { BlockList, isIP } from 'node:net'
import {
  WEBHOOK_DELIVERY,
  WEBHOOK_DENIED_HOST_NAMES,
  WEBHOOK_DENIED_RANGES,
  WEBHOOK_LIMITS,
  WebhookFailure,
} from '#app/webhooks/constants/webhooks'
import env from '#start/env'

/*
 * What a webhook may call, checked when an endpoint is saved and again before every attempt: an
 * absolute URL with no credentials and no fragment, `https:` in production, whose host name
 * resolves (once, every address) to no address of `WEBHOOK_DENIED_RANGES`. The call then goes to
 * the address checked here, never to a second resolution (`webhook-sender.ts`).
 */

/*
 * Two lists, never one: `BlockList` matches an IPv4 address against an IPv6 rule that maps IPv4
 * (`::ffff:0:0/96`), so one list would deny every IPv4 address. An IPv4 address is checked
 * against the IPv4 rules only, an IPv6 one against the IPv6 rules once any IPv4 it carries has
 * been read out (`embeddedIpv4`).
 */
const deniedIpv4 = new BlockList()
for (const range of WEBHOOK_DENIED_RANGES.ipv4) {
  const [address, prefix] = range.split('/')
  deniedIpv4.addSubnet(address, Number(prefix), 'ipv4')
}
const deniedIpv6 = new BlockList()
for (const range of WEBHOOK_DENIED_RANGES.ipv6) {
  const [address, prefix] = range.split('/')
  deniedIpv6.addSubnet(address, Number(prefix), 'ipv6')
}

/**
 * The IPv4 address an IPv6 address carries, or null: IPv4-mapped (`::ffff:10.0.0.1`), the NAT64
 * well-known prefix (`64:ff9b::/96`) and the deprecated IPv4-compatible form (`::10.0.0.1`).
 * Read from the canonical form `URL` gives, so every spelling of one address reads the same.
 */
function embeddedIpv4(address: string): string | null {
  let canonical: string
  try {
    canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1)
  } catch {
    return null
  }
  const match = /^(?:::ffff:|64:ff9b::|::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical)
  if (!match) return null
  const high = Number.parseInt(match[1], 16)
  const low = Number.parseInt(match[2], 16)
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.')
}

/** Whether a webhook may never call this address (anything that is not an IP address included). */
export function isDeniedWebhookAddress(address: string): boolean {
  try {
    const family = isIP(address)
    if (family === 4) return deniedIpv4.check(address, 'ipv4')
    if (family !== 6) return true
    const ipv4 = embeddedIpv4(address)
    return ipv4 !== null ? deniedIpv4.check(ipv4, 'ipv4') : deniedIpv6.check(address, 'ipv6')
  } catch {
    // An address `BlockList` cannot read (a zone id, say) is never called.
    return true
  }
}

/** Whether URLs must be `https:` here: in production only (development and tests take `http:`). */
export function webhooksRequireHttps(nodeEnv: string = env.get('NODE_ENV')): boolean {
  return nodeEnv === 'production'
}

export type WebhookUrlRefusal = {
  ok: false
  failure: WebhookFailure
  /** Says what is wrong without repeating the URL. */
  message: string
}

/**
 * The URL parsed when its form is one a webhook may call, else why not. Pure: nothing is
 * resolved here.
 */
export function webhookUrlProblem(
  raw: string,
  { requireHttps }: { requireHttps: boolean },
): { ok: true; url: URL; host: string } | WebhookUrlRefusal {
  const refuse = (message: string): WebhookUrlRefusal => ({
    ok: false,
    failure: WebhookFailure.InvalidUrl,
    message,
  })
  if (raw.length > WEBHOOK_LIMITS.urlMaxLength)
    return refuse(`The URL is longer than ${WEBHOOK_LIMITS.urlMaxLength} characters.`)
  if (!URL.canParse(raw)) return refuse('The URL is not an absolute URL.')
  const url = new URL(raw)
  const allowed = requireHttps ? ['https:'] : ['https:', 'http:']
  if (!allowed.includes(url.protocol))
    return refuse(requireHttps ? 'The URL must use https.' : 'The URL must use https or http.')
  if (url.username !== '' || url.password !== '')
    return refuse('The URL must not hold a user name or a password.')
  if (raw.includes('#')) return refuse('The URL must not hold a fragment.')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (host === '') return refuse('The URL has no host.')
  return { ok: true, url, host }
}

/** One address a host name resolves to. */
export type ResolvedAddress = { address: string; family: number }

export type WebhookUrlCheck =
  | { ok: true; url: URL; host: string; address: ResolvedAddress }
  | WebhookUrlRefusal

export type WebhookUrlCheckOptions = {
  requireHttps: boolean
  /** Resolves a host name to all its addresses (`WebhookResolver`). */
  resolve: (host: string) => Promise<ResolvedAddress[]>
  /**
   * Addresses let through although denied: empty in the app. Only the specs of the sender give
   * one (`127.0.0.1`), to reach a server of their own.
   */
  allowedAddresses?: readonly string[]
  /** How long the resolution may take; `WEBHOOK_DELIVERY.resolveTimeoutMs` when not given. */
  resolveTimeoutMs?: number
}

/** Whether a host name is one of this machine's, refused by name (`WEBHOOK_DENIED_HOST_NAMES`). */
export function isDeniedHostName(host: string): boolean {
  const name = host.toLowerCase().replace(/\.+$/, '')
  return (
    (WEBHOOK_DENIED_HOST_NAMES as readonly string[]).includes(name) || name.endsWith('.localhost')
  )
}

export const TIMED_OUT = Symbol('timed out')

/** `promise`, or `TIMED_OUT` once `ms` have passed; the timer never keeps the process alive. */
export async function within<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), Math.max(ms, 0))
    timer.unref()
  })
  try {
    return await Promise.race([promise, deadline])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Checks the URL's form, resolves its host name once (every address, within
 * `resolveTimeoutMs`) and refuses it when any address is denied. Answers the address the call
 * must go to.
 */
export async function checkWebhookUrl(
  raw: string,
  {
    requireHttps,
    resolve,
    allowedAddresses = [],
    resolveTimeoutMs = WEBHOOK_DELIVERY.resolveTimeoutMs,
  }: WebhookUrlCheckOptions,
): Promise<WebhookUrlCheck> {
  const form = webhookUrlProblem(raw, { requireHttps })
  if (!form.ok) return form
  const isDenied = (address: string) =>
    !allowedAddresses.includes(address) && isDeniedWebhookAddress(address)
  const deniedRefusal: WebhookUrlRefusal = {
    ok: false,
    failure: WebhookFailure.DeniedAddress,
    message: 'The URL points to a private or reserved address.',
  }

  const literal = isIP(form.host)
  if (literal !== 0) {
    if (isDenied(form.host)) return deniedRefusal
    return { ...form, address: { address: form.host, family: literal } }
  }
  if (isDeniedHostName(form.host)) return deniedRefusal

  let addresses: ResolvedAddress[]
  try {
    const resolved = await within(resolve(form.host), resolveTimeoutMs)
    if (resolved === TIMED_OUT) {
      return {
        ok: false,
        failure: WebhookFailure.Timeout,
        message: 'The host name did not resolve in time.',
      }
    }
    addresses = resolved
  } catch {
    addresses = []
  }
  if (addresses.length === 0)
    return {
      ok: false,
      failure: WebhookFailure.Network,
      message: 'The host name does not resolve.',
    }
  if (addresses.some((entry) => isDenied(entry.address))) return deniedRefusal
  return { ...form, address: addresses[0] }
}
