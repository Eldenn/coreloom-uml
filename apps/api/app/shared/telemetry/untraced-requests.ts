import type { RequestOptions } from 'node:http'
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
