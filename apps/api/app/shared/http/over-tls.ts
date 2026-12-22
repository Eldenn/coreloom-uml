import { AGENT_TOOL_VALUES_LOCAL_HOSTS } from '#app/agent-configs/constants/agent-tools'

/**
 * Whether the request reached us over TLS: directly, through the proxy in front of the API (its
 * `X-Forwarded-Proto`), or from the developer's own machine or a container on it.
 */
export function overTls(
  protocol: string,
  forwardedProto: string | undefined,
  host: string,
): boolean {
  const hostname = host.replace(/:\d+$/, '')
  return (
    protocol === 'https' ||
    forwardedProto?.split(',')[0]?.trim() === 'https' ||
    (AGENT_TOOL_VALUES_LOCAL_HOSTS as readonly string[]).includes(hostname)
  )
}
