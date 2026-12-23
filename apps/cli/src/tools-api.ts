import { type AgentTool, agentToolSchema, isMcpTool, type McpTool } from '@coreloom-uml/catalog'
import { errorMessage, type FetchLike, REQUEST_TIMEOUT_MS } from './api.ts'
import { CliError } from './errors.ts'

/** What `GET /agent-configs/:id/generations/:generationId/tools/:slug/launch` answers. */
export type ToolLaunch = {
  /** The server as the pulled generation froze it. */
  tool: McpTool
  /** By variable name. Kept in memory only, never printed. */
  values: Record<string, string>
  /** The required variables without a value. */
  missing: string[]
}

/** A tool of a configuration as `GET /agent-configs/:id` lists it: the names of its values only. */
export type ConfigTool = { tool: AgentTool; valueNames: string[] }

/** `host.docker.internal`: this machine, as a container on it reaches it. */
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', 'host.docker.internal']

/** Whether values may be asked for, or a key sent, to this URL: HTTPS, or this machine. */
export function isSecureUrl(url: string): boolean {
  const parsed = new URL(url)
  return parsed.protocol === 'https:' || LOCAL_HOSTS.includes(parsed.hostname)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Asks for a JSON body with a key, without following redirects (the key never goes elsewhere). */
export async function requestJson(
  method: 'GET' | 'POST',
  url: string,
  apiUrl: string,
  key: string,
  doFetch: FetchLike,
): Promise<{ response: Response; body: unknown }> {
  let response: Response
  try {
    response = await doFetch(url, {
      method,
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new CliError(`Could not reach ${apiUrl}: ${reason}`)
  }
  return { response, body: await response.json().catch(() => null) }
}

export function getJson(
  url: string,
  apiUrl: string,
  key: string,
  doFetch: FetchLike,
): Promise<{ response: Response; body: unknown }> {
  return requestJson('GET', url, apiUrl, key, doFetch)
}

export function unexpected(apiUrl: string): CliError {
  return new CliError(`Unexpected answer from ${apiUrl}: is it a Coreloom UML API?`)
}

export function failure(response: Response, body: unknown, apiUrl: string): CliError {
  if (response.status >= 300 && response.status < 400) {
    return new CliError(`${apiUrl} answered with a redirect: pass the API's own URL.`)
  }
  const message = errorMessage(body)
  return new CliError(`The API answered ${response.status}${message ? `: ${message}` : ''}.`)
}

/**
 * Reads what `mcp run` starts a server with, with the key that holds the `secrets` ability. The
 * values are returned, never printed: an error message never quotes the body of an answer that
 * succeeded.
 */
export async function fetchToolLaunch(options: {
  apiUrl: string
  secretsKey: string
  configId: number
  generationId: number
  slug: string
  fetch?: FetchLike
}): Promise<ToolLaunch> {
  const { apiUrl } = options
  if (!isSecureUrl(apiUrl)) {
    throw new CliError(`Tool values are only read over HTTPS, and ${apiUrl} is not.`)
  }
  const url = `${apiUrl}/agent-configs/${options.configId}/generations/${options.generationId}/tools/${encodeURIComponent(options.slug)}/launch`
  const { response, body } = await getJson(url, apiUrl, options.secretsKey, options.fetch ?? fetch)
  if (response.ok) {
    const answer = body as { tool?: unknown; values?: unknown; missing?: unknown } | null
    const parsed = agentToolSchema.safeParse(answer?.tool)
    const values = answer?.values
    if (
      !parsed.success ||
      !isMcpTool(parsed.data) ||
      parsed.data.slug !== options.slug ||
      !values ||
      typeof values !== 'object' ||
      !Object.values(values).every((value) => typeof value === 'string') ||
      !Array.isArray(answer?.missing)
    ) {
      throw unexpected(apiUrl)
    }
    return {
      tool: parsed.data,
      values: values as Record<string, string>,
      missing: answer.missing.filter((name): name is string => typeof name === 'string'),
    }
  }
  switch (response.status) {
    case 401:
      throw new CliError(
        'The secrets key was refused: it may be expired or revoked. Store a new one with "coreloom-uml config set-key --secrets".',
      )
    case 403:
      throw new CliError(
        `${errorMessage(body) ?? 'Refused'} Tool values need a key with the secrets ability alone.`,
      )
    case 404:
      throw new CliError(
        `${errorMessage(body) ?? 'Not found'} (tool ${options.slug}). Pull the conventions again, or check that tools are enabled for your account.`,
      )
    case 429:
      throw new CliError('Too many requests: try again in a minute.')
    case 503:
      throw new CliError(
        `${errorMessage(body) ?? 'Tool values are unavailable'}: the instance cannot open them.`,
      )
    default:
      throw failure(response, body, apiUrl)
  }
}

/**
 * The tools a configuration holds now and the names of the variables that have a value, with the
 * key `status` uses (`read`). No value is ever in this answer.
 */
export async function fetchConfigTools(options: {
  apiUrl: string
  apiKey: string
  configId: number
  fetch?: FetchLike
}): Promise<ConfigTool[]> {
  const { apiUrl } = options
  const { response, body } = await getJson(
    `${apiUrl}/agent-configs/${options.configId}`,
    apiUrl,
    options.apiKey,
    options.fetch ?? fetch,
  )
  if (!response.ok) throw failure(response, body, apiUrl)
  const tools = (body as { config?: { tools?: unknown } } | null)?.config?.tools
  if (tools === undefined) return []
  if (!Array.isArray(tools)) throw unexpected(apiUrl)
  return tools.flatMap((item: unknown): ConfigTool[] => {
    const {
      id: _id,
      values,
      createdAt: _c,
      updatedAt: _u,
      registry: _r,
      ...rest
    } = (item ?? {}) as Record<string, unknown>
    const parsed = agentToolSchema.safeParse(rest)
    if (!parsed.success) return []
    const valueNames = Array.isArray(values)
      ? values
          .map((value) => (value as { name?: unknown } | null)?.name)
          .filter((name): name is string => typeof name === 'string')
      : []
    return [{ tool: parsed.data, valueNames }]
  })
}
