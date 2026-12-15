import { request as httpRequest, type RequestOptions } from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { LookupFunction } from 'node:net'
import app from '@adonisjs/core/services/app'
import { WEBHOOK_DELIVERY, WebhookFailure } from '#app/webhooks/constants/webhooks'
import {
  checkWebhookUrl,
  type ResolvedAddress,
  webhooksRequireHttps,
} from '#app/webhooks/services/webhook-address'
import WebhookResolver from '#app/webhooks/services/webhook-resolver'

/** One call: the endpoint's URL, the body as it is signed, and the headers to send. */
export type WebhookCall = {
  url: string
  body: string
  headers: Record<string, string>
}

/**
 * How the call went. `answerBytes` is how much of the answer was read (never more than
 * `WEBHOOK_DELIVERY.answerMaxBytes`); the answer itself is thrown away, never returned.
 */
export type WebhookCallResult =
  | { delivered: true; statusCode: number; durationMs: number; answerBytes: number }
  | {
      delivered: false
      failure: WebhookFailure
      statusCode: number | null
      durationMs: number
      answerBytes: number
    }

export type WebhookSenderOptions = {
  /** Resolves host names; the container's `WebhookResolver` when not given. */
  resolver?: Pick<WebhookResolver, 'resolve'>
  /** `https:` only; in production when not given (`webhooksRequireHttps`). */
  requireHttps?: boolean
  /**
   * Denied addresses let through anyway. Never given by the app: only the sender's specs pass one
   * (`127.0.0.1`), to reach a server of their own and test the rest of the guard for real.
   */
  allowedAddresses?: readonly string[]
  /** How long a call may take; `WEBHOOK_DELIVERY.timeoutMs` when not given. */
  timeoutMs?: number
}

const elapsed = (started: number) => Math.round(performance.now() - started)

/**
 * Makes one webhook call. Before each call the URL is checked again (`checkWebhookUrl`: form,
 * one resolution of the host name, denied ranges) and the connection goes to the address checked
 * there, pinned through `lookup`: the Host header and TLS's server name keep the host name, so
 * the certificate is still verified against it. No redirect is followed (a 3xx is a failure),
 * the call, the resolution of its host name included, is given up after `timeoutMs`, and at most
 * `answerMaxBytes` of the answer are read, then dropped. Outgoing calls with the webhooks'
 * User-Agent make no OpenTelemetry span (`isUntracedOutgoingRequest`): the URL's path and query
 * often hold a capability token. Resolved from the container: the job's specs swap it
 * (`FakeWebhookSender`).
 */
export default class WebhookSender {
  constructor(private readonly options: WebhookSenderOptions = {}) {}

  async send(call: WebhookCall): Promise<WebhookCallResult> {
    // One deadline for the whole call, from here: the resolution of the host name counts in it.
    const started = performance.now()
    const timeoutMs = this.options.timeoutMs ?? WEBHOOK_DELIVERY.timeoutMs
    const resolver = this.options.resolver ?? (await app.container.make(WebhookResolver))
    const checked = await checkWebhookUrl(call.url, {
      requireHttps: this.options.requireHttps ?? webhooksRequireHttps(),
      resolve: (host) => resolver.resolve(host),
      allowedAddresses: this.options.allowedAddresses,
      resolveTimeoutMs: Math.min(WEBHOOK_DELIVERY.resolveTimeoutMs, timeoutMs),
    })
    if (!checked.ok) {
      return {
        delivered: false,
        failure: checked.failure,
        statusCode: null,
        durationMs: elapsed(started),
        answerBytes: 0,
      }
    }
    const remainingMs = timeoutMs - (performance.now() - started)
    if (remainingMs <= 0) {
      return {
        delivered: false,
        failure: WebhookFailure.Timeout,
        statusCode: null,
        durationMs: elapsed(started),
        answerBytes: 0,
      }
    }
    return this.#post(checked.url, checked.address, call, started, remainingMs)
  }

  #post(
    url: URL,
    address: ResolvedAddress,
    call: WebhookCall,
    started: number,
    timeoutMs: number,
  ): Promise<WebhookCallResult> {
    // The only address the connection may reach: the one just checked.
    const pinned: LookupFunction = (_host, options, callback) => {
      if (options.all) {
        return (callback as unknown as (error: null, list: ResolvedAddress[]) => void)(null, [
          address,
        ])
      }
      callback(null, address.address, address.family)
    }
    const options: RequestOptions = {
      method: 'POST',
      lookup: pinned,
      agent: false,
      headers: { ...call.headers, 'content-length': String(Buffer.byteLength(call.body)) },
    }
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest

    return new Promise((resolve) => {
      let settled = false
      let timedOut = false
      let statusCode: number | null = null
      let answerBytes = 0

      const finish = (failure: WebhookFailure | null) => {
        if (settled) return
        settled = true
        clearTimeout(deadline)
        req.destroy()
        const durationMs = elapsed(started)
        resolve(
          failure === null && statusCode !== null
            ? { delivered: true, statusCode, durationMs, answerBytes }
            : {
                delivered: false,
                failure: failure ?? WebhookFailure.Network,
                statusCode,
                durationMs,
                answerBytes,
              },
        )
      }

      // Once the status is in, what the call amounts to, however the answer's body ends.
      const answered = (status: number) =>
        status >= 200 && status < 300 ? null : WebhookFailure.HttpStatus

      const req = send(url, options, (res) => {
        const status = res.statusCode ?? 0
        statusCode = status
        if (status >= 300 && status < 400) return finish(WebhookFailure.Redirect)
        res.on('data', (chunk: Buffer) => {
          answerBytes = Math.min(answerBytes + chunk.length, WEBHOOK_DELIVERY.answerMaxBytes)
          if (answerBytes >= WEBHOOK_DELIVERY.answerMaxBytes) finish(answered(status))
        })
        res.on('end', () => finish(answered(status)))
        res.on('close', () => finish(answered(status)))
        res.on('error', () => finish(answered(status)))
      })
      // An answer whose body never ends still counts by its status; no status in time is a timeout.
      const deadline = setTimeout(() => {
        timedOut = true
        finish(statusCode === null ? WebhookFailure.Timeout : answered(statusCode))
      }, timeoutMs)
      req.on('error', () => finish(timedOut ? WebhookFailure.Timeout : WebhookFailure.Network))
      req.end(call.body)
    })
  }
}
