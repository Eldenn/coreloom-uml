import env from '#start/env'

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/

type AddressSettings = { configured: string | undefined; port: number; nodeEnv: string }

const settings = (): AddressSettings => ({
  configured: env.get('API_URL'),
  port: env.get('PORT'),
  nodeEnv: env.get('NODE_ENV'),
})

/**
 * The API's public address: `API_URL`, else this machine in development. A deployment has to say
 * it: behind a proxy nothing here knows it.
 */
export function publicApiUrl({ configured, port, nodeEnv } = settings()): string | undefined {
  const address = configured?.trim()
  if (address) return address
  return nodeEnv === 'development' ? `http://localhost:${port}` : undefined
}

/**
 * Whether an instance on the developer's machine listens there alone: a container of that machine
 * comes from another address, so it may get no answer.
 */
export function listensOnLocalhostOnly(apiUrl: string | undefined, listenHost: string): boolean {
  if (!apiUrl || !URL.canParse(apiUrl)) return false
  return LOOPBACK.test(new URL(apiUrl).hostname) && LOOPBACK.test(listenHost)
}
