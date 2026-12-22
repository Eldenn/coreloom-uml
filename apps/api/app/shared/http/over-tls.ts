/** The developer's own machine, and that machine as a container on it names it. */
const LOCAL_HOSTS: readonly string[] = [
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'host.docker.internal',
]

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
    LOCAL_HOSTS.includes(hostname)
  )
}
