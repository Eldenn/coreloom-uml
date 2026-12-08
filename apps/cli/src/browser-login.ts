import { hostname, platform } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FetchLike } from './api.ts'
import { CliError } from './errors.ts'
import type { Io } from './io.ts'
import type { CommandRunner } from './run-command.ts'
import { failure, unexpected } from './tools-api.ts'

/** The longest a request of the login may take. */
const REQUEST_TIMEOUT_MS = 15_000

export type BrowserLoginOptions = {
  apiUrl: string
  io: Io
  run: CommandRunner
  fetch?: FetchLike
  /** The machine's name, shown on the page (`os.hostname()`). */
  client?: string
  /** Waits between two polls (swapped in tests). */
  wait?: (ms: number) => Promise<unknown>
}

type Started = {
  deviceCode: string
  userCode: string
  verificationUrl: string
  interval: number
  expiresAt: string
}

/** POSTs a JSON body without a key and without following redirects. */
async function post(
  options: BrowserLoginOptions,
  path: string,
  body: unknown,
): Promise<{ response: Response; body: unknown }> {
  let response: Response
  try {
    response = await (options.fetch ?? fetch)(`${options.apiUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new CliError(`Could not reach ${options.apiUrl}: ${reason}`)
  }
  return { response, body: await response.json().catch(() => null) }
}

function isStarted(body: unknown): body is Started {
  const value = (body ?? {}) as Record<string, unknown>
  return (
    typeof value.deviceCode === 'string' &&
    typeof value.userCode === 'string' &&
    typeof value.verificationUrl === 'string' &&
    typeof value.interval === 'number' &&
    typeof value.expiresAt === 'string'
  )
}

/** Opens the page in the default browser; a failure only means the address must be opened by hand. */
async function openBrowser(url: string, run: CommandRunner): Promise<void> {
  // Only a web page: the address comes from the instance, and an opener starts any scheme's app.
  if (!/^https?:\/\//.test(url)) return
  const [command, args]: [string, string[]] =
    platform() === 'darwin'
      ? ['open', [url]]
      : platform() === 'win32'
        ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
        : ['xdg-open', [url]]
  await run(command, args, { cwd: process.cwd(), timeoutMs: 10_000 })
}

/**
 * Gets a key through the browser (RFC 8628's device flow): asks the instance for a login, shows its
 * code and opens the page where the owner checks it and approves, then polls until the key comes.
 * Null when the instance offers no browser login (older than the CLI), for the caller to ask for a
 * key instead.
 */
export async function browserLogin(options: BrowserLoginOptions): Promise<string | null> {
  const { io, apiUrl } = options
  const started = await post(options, '/cli/logins', {
    client: (options.client ?? hostname()).slice(0, 60) || 'unknown machine',
  })
  if (started.response.status === 404) return null
  if (!started.response.ok) throw failure(started.response, started.body, apiUrl)
  if (!isStarted(started.body)) throw unexpected(apiUrl)
  const login = started.body

  io.log(`Your code: ${login.userCode}`)
  io.log(`Approve it in your browser, signed in to your account: ${login.verificationUrl}`)
  await openBrowser(login.verificationUrl, options.run)
  io.log('Waiting for your answer… (Ctrl+C to stop)')

  const wait = options.wait ?? sleep
  const deadline = Date.parse(login.expiresAt)
  while (Date.now() < deadline) {
    await wait(login.interval * 1000)
    const polled = await post(options, '/cli/logins/collect', { deviceCode: login.deviceCode })
    if (!polled.response.ok) throw failure(polled.response, polled.body, apiUrl)
    const answer = (polled.body ?? {}) as { status?: unknown; secret?: unknown }
    switch (answer.status) {
      case 'pending':
        continue
      case 'approved':
        if (typeof answer.secret !== 'string') throw unexpected(apiUrl)
        return answer.secret
      case 'denied':
        throw new CliError('The login was denied in the browser: no key was made.')
      case 'expired':
        throw new CliError('The login expired: run "coreloom-uml login" again.')
      default:
        throw unexpected(apiUrl)
    }
  }
  throw new CliError('The login expired: run "coreloom-uml login" again.')
}
