import { type FetchLike, type ProjectRef, projectRefs } from './api.ts'
import { browserLogin } from './browser-login.ts'
import { CliError, ExitCode } from './errors.ts'
import type { Io } from './io.ts'
import { type CommandRunner, runCommand } from './run-command.ts'
import {
  API_URL_ENV,
  assertApiKey,
  listInstances,
  normalizeApiUrl,
  removeGithubLogin,
  removeInstance,
  resolveApiUrl,
  storeInstance,
} from './settings.ts'
import { failure, getJson, isSecureUrl, unexpected } from './tools-api.ts'

/** The most items a list asks for: `PAGINATION_MAX_PER_PAGE` of the API. */
const PER_PAGE = 100

export type ConfigSummary = { id: number; name: string; projects: ProjectRef[] }

export type Connection = { apiUrl: string; apiKey: string; fetch?: FetchLike }

/** One page of a paginated list (`{ data, meta }`), with the refusals said plainly. */
async function listPage(connection: Connection, path: string): Promise<unknown[]> {
  const { apiUrl } = connection
  const { response, body } = await getJson(
    `${apiUrl}${path}?perPage=${PER_PAGE}`,
    apiUrl,
    connection.apiKey,
    connection.fetch ?? fetch,
  )
  if (response.ok) {
    const data = (body as { data?: unknown } | null)?.data
    if (!Array.isArray(data)) throw unexpected(apiUrl)
    return data
  }
  switch (response.status) {
    case 401:
      throw new CliError(
        `The API key was refused by ${apiUrl}: it may be expired or revoked. Run "coreloom-uml login" again.`,
      )
    case 403:
      throw new CliError('The API key lacks the read ability.')
    case 429:
      throw new CliError('Too many requests: try again in a minute.')
    default:
      throw failure(response, body, apiUrl)
  }
}

/**
 * The account's agent conventions, most recently changed first.
 * ponytail: the first 100 only; page through `meta.lastPage` if an account ever holds more.
 */
export async function listConfigs(connection: Connection): Promise<ConfigSummary[]> {
  return (await listPage(connection, '/agent-configs')).flatMap((item) => {
    const { id, name, projects, projectId } = (item ?? {}) as Record<string, unknown>
    if (typeof id !== 'number' || typeof name !== 'string') return []
    // An older instance sends the id of the only project they could sit in.
    const only =
      typeof projectId === 'number' ? [{ id: projectId, name: `project ${projectId}` }] : []
    return [{ id, name, projects: projects ? projectRefs(projects) : only }]
  })
}

export type LoginOptions = {
  io: Io
  apiUrl?: string
  /** Take a key made by hand instead of approving the login in the browser. */
  withToken?: boolean
  env?: NodeJS.ProcessEnv
  fetch?: FetchLike
  /** Opens the browser (swapped in tests). */
  run?: CommandRunner
  /** Waits between two polls of the browser login (swapped in tests). */
  wait?: (ms: number) => Promise<unknown>
  /** The machine's name the page shows (`os.hostname()`). */
  client?: string
}

/** The instance to log in to: the flag, the environment, else asked (the default proposed). */
export async function loginUrl(
  options: Pick<LoginOptions, 'io' | 'apiUrl'>,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const given = options.apiUrl?.trim() || env[API_URL_ENV]?.trim()
  if (given) return normalizeApiUrl(given)
  if (!options.io.interactive) {
    throw new CliError(`Pass --api-url <url> (or set ${API_URL_ENV}): the address of the API.`)
  }
  const { defaultApiUrl } = await listInstances(env)
  const answer = await options.io.text(
    'Address of the Coreloom UML API (e.g. https://uml.example.com/api, http://localhost:3333)',
    defaultApiUrl ?? undefined,
  )
  if (!answer?.trim()) throw new CliError('No address given.')
  return normalizeApiUrl(answer.trim())
}

/** A key made by hand in the app: typed hidden in a terminal, else read on standard input. */
async function pastedKey(io: Io): Promise<string> {
  io.log(
    'Create a key in the app, under Settings, API keys (read is enough; write for "map push").',
  )
  const raw = io.interactive ? await io.secret('API key (clu_…)') : await io.readStdin()
  const apiKey = raw.trim()
  if (!apiKey) throw new CliError('No key read.')
  return apiKey
}

/**
 * `login`: asks for the instance, gets a key through the browser (in a terminal, unless
 * `withToken`), else takes one typed hidden or read on standard input, checks that the key opens
 * that instance, and stores it for that instance only, which becomes the default.
 * Returns the connection, for `init` to go on with.
 */
export async function login(options: LoginOptions): Promise<Connection> {
  const { io } = options
  const env = options.env ?? process.env
  const apiUrl = await loginUrl(options, env)
  if (!isSecureUrl(apiUrl)) {
    io.warn(`Warning: ${apiUrl} is not HTTPS, the key would travel in clear.`)
  }
  let apiKey: string | null = null
  if (io.interactive && !options.withToken) {
    apiKey = await browserLogin({
      apiUrl,
      io,
      run: options.run ?? runCommand,
      ...(options.fetch && { fetch: options.fetch }),
      ...(options.wait && { wait: options.wait }),
      ...(options.client && { client: options.client }),
    })
    if (!apiKey) io.log(`${apiUrl} offers no browser login yet: paste a key instead.`)
  }
  apiKey ??= await pastedKey(io)
  assertApiKey(apiKey)

  const connection = { apiUrl, apiKey, ...(options.fetch && { fetch: options.fetch }) }
  const configs = await listConfigs(connection)
  const path = await storeInstance(apiUrl, apiKey, env)
  io.log(
    `Connected to ${apiUrl}: ${configs.length} agent convention(s) found. Key stored in ${path}, ` +
      'for this instance only; it is now the default one.',
  )
  return connection
}

/** `logout`: forgets the keys `login` stored for one instance (the default one unless named). */
export async function logout(options: {
  io: Io
  apiUrl?: string
  env?: NodeJS.ProcessEnv
}): Promise<ExitCode> {
  const env = options.env ?? process.env
  const apiUrl = await resolveApiUrl(options.apiUrl, undefined, env)
  const account = await removeInstance(apiUrl, env)
  const github = await removeGithubLogin(apiUrl, env)
  if (!account && !github) throw new CliError(`No key stored for ${apiUrl}.`)
  options.io.log(
    account && github
      ? `Keys for ${apiUrl} forgotten, the GitHub one included. Revoke them in the app too if they may have leaked.`
      : `${github ? 'GitHub key' : 'Key'} for ${apiUrl} forgotten. Revoke it in the app too if it may have leaked.`,
  )
  return ExitCode.Ok
}
