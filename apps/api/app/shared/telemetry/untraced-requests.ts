import type { IncomingMessage, RequestOptions } from 'node:http'
import { WEBHOOK_USER_AGENT } from '#app/webhooks/constants/webhooks'

/**
 * The User-Agents of outgoing calls that must make no OpenTelemetry span: a webhook's URL is a
 * stranger's, its path and query often hold a capability token (Slack, Discord, `?token=`), and
 * `@opentelemetry/instrumentation-http` would put it whole in `url.full`.
 */
const UNTRACED_USER_AGENTS: ReadonlySet<string> = new Set([WEBHOOK_USER_AGENT])

/**
 * `ignoreOutgoingRequestHook` of the HTTP instrumentation (`instrumentation.ts`): true for a call
 * whose User-Agent is one of `UNTRACED_USER_AGENTS`, whatever the case of the header's name.
 * Reads nothing but the headers; never throws.
 */
export function isUntracedOutgoingRequest(request: Pick<RequestOptions, 'headers'>): boolean {
  const headers = request.headers
  if (!headers || Array.isArray(headers)) return false
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() === 'user-agent' && typeof value === 'string') {
      return UNTRACED_USER_AGENTS.has(value)
    }
  }
  return false
}

/**
 * The incoming routes that make no OpenTelemetry span: the code panel
 * (`GET /code-maps/:id/source`), whose query names a file of the owner's repository, which
 * `@opentelemetry/instrumentation-http` would put in `url.query`. Matched on the path alone,
 * decoded, repeated and trailing slashes folded, in any case, whatever the method.
 */
const UNTRACED_INCOMING_PATH = /^\/code-maps\/[^/]+\/source$/i

/**
 * `ignoreIncomingRequestHook` of the HTTP instrumentation (`instrumentation.ts`): true for a
 * request to a route of `UNTRACED_INCOMING_PATH`, and for a path that cannot be decoded (fail
 * closed: a span too few costs nothing, a span too many may hold a file's path). The path is
 * decoded with `decodeURIComponent`, which also decodes `%2F` where `decodeURI` would not.
 * Reads nothing but the URL; never throws.
 */
export function isUntracedIncomingRequest(request: Pick<IncomingMessage, 'url'>): boolean {
  const raw = (request.url ?? '').split(/[?#]/, 1)[0] ?? ''
  let path: string
  try {
    path = decodeURIComponent(raw)
  } catch {
    return true
  }
  const folded = path.replace(/\/{2,}/g, '/').replace(/\/+$/, '')
  return UNTRACED_INCOMING_PATH.test(folded)
}
