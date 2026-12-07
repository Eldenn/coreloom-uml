import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { CliError } from './errors.ts'

export const API_URL_ENV = 'CORELOOM_UML_API_URL'
export const API_KEY_ENV = 'CORELOOM_UML_API_KEY'

/** Prefix of the account API keys the CLI authenticates with. */
export const API_KEY_PREFIX = 'clu_'

/** The per-user configuration file: `$XDG_CONFIG_HOME/coreloom-uml/config.json`. */
export function userConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(base, 'coreloom-uml', 'config.json')
}

/**
 * `apiKey`: the key `pull`, `status`, `map push`… use (`read`, `write`). `secretsKey`: the key
 * `mcp run` reads tool values with, which holds the `secrets` ability alone and is never read
 * from the environment, where the coding tool, and so the agent, would see it. `secretsApiUrl`:
 * the only API it is ever sent to, recorded with it, since the manifest that names the API sits
 * in the repository, where anyone who can commit could change it.
 */
type UserConfig = {
  apiKey?: string
  secretsKey?: string
  secretsApiUrl?: string
  /**
   * The instances `login` connected, by API URL: each key is only ever sent to its own instance.
   * `defaultApiUrl`: the one used when neither a flag, the environment nor a manifest names one.
   */
  instances?: Record<string, { apiKey: string }>
  defaultApiUrl?: string
}

async function readUserConfig(env: NodeJS.ProcessEnv): Promise<UserConfig> {
  let text: string
  try {
    text = await readFile(userConfigPath(env), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw error
  }
  try {
    const value = JSON.parse(text) as unknown
    return value && typeof value === 'object' ? (value as UserConfig) : {}
  } catch {
    throw new CliError(`${userConfigPath(env)} is not valid JSON.`)
  }
}

/**
 * The API key for `apiUrl`, from `CORELOOM_UML_API_KEY`, then the key `login` stored for that
 * instance, then the one `config set-key` stored (for any instance). Never from an argument, so
 * that it stays out of the shell history.
 */
export async function resolveApiKey(
  env: NodeJS.ProcessEnv = process.env,
  apiUrl?: string,
): Promise<string | null> {
  const fromEnv = env[API_KEY_ENV]?.trim()
  if (fromEnv) return fromEnv
  const config = await readUserConfig(env)
  const forInstance = apiUrl ? config.instances?.[apiUrl]?.apiKey?.trim() : undefined
  return forInstance || config.apiKey?.trim() || null
}

/** The API key for `apiUrl`, or an error that says how to get one. */
export async function requireApiKey(
  env: NodeJS.ProcessEnv,
  apiUrl: string,
  ability: 'read' | 'write' = 'read',
): Promise<string> {
  const key = await resolveApiKey(env, apiUrl)
  if (!key) {
    throw new CliError(
      `No API key for ${apiUrl}: run "coreloom-uml login" (or export ${API_KEY_ENV}). ` +
        `Create the key in the app under Settings, API keys, with the ${ability} ability.`,
    )
  }
  return key
}

/** The instances `login` connected, and the default one. */
export async function listInstances(
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ urls: string[]; defaultApiUrl: string | null }> {
  const config = await readUserConfig(env)
  return {
    urls: Object.keys(config.instances ?? {}),
    defaultApiUrl: config.defaultApiUrl ?? null,
  }
}

/** Stores the key of one instance and makes it the default. */
export async function storeInstance(
  apiUrl: string,
  key: string,
  env: NodeJS.ProcessEnv = process.env,
) {
  const config = await readUserConfig(env)
  return storeUserConfig(
    key,
    { instances: { ...config.instances, [apiUrl]: { apiKey: key } }, defaultApiUrl: apiUrl },
    env,
  )
}

/** Forgets one instance's key; the default moves to another instance, if any is left. */
export async function removeInstance(
  apiUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  const config = await readUserConfig(env)
  if (!config.instances?.[apiUrl]) return false
  const { [apiUrl]: _removed, ...instances } = config.instances
  const next: UserConfig = { ...config, instances }
  if (config.defaultApiUrl === apiUrl) {
    const other = Object.keys(instances)[0]
    if (other) next.defaultApiUrl = other
    else delete next.defaultApiUrl
  }
  await writeUserConfig(next, env)
  return true
}

export function assertApiKey(key: string): void {
  if (!key.startsWith(API_KEY_PREFIX) || /\s/.test(key)) {
    throw new CliError(`An API key starts with "${API_KEY_PREFIX}" and has no spaces.`)
  }
}

/**
 * The key `mcp run` reads tool values with and the API it was stored for: from the configuration
 * file only, never from the environment.
 */
export async function resolveSecretsKey(
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ key: string; apiUrl: string } | null> {
  const config = await readUserConfig(env)
  const key = config.secretsKey?.trim()
  const apiUrl = config.secretsApiUrl?.trim()
  return key && apiUrl ? { key, apiUrl: normalizeApiUrl(apiUrl) } : null
}

/** Writes the key to the configuration file, readable by its owner only. */
export async function storeApiKey(key: string, env: NodeJS.ProcessEnv = process.env) {
  return storeUserConfig(key, { apiKey: key }, env)
}

/** Writes the secrets key with the only API URL it may be sent to. */
export async function storeSecretsKey(
  key: string,
  apiUrl: string,
  env: NodeJS.ProcessEnv = process.env,
) {
  return storeUserConfig(key, { secretsKey: key, secretsApiUrl: apiUrl }, env)
}

async function storeUserConfig(key: string, entries: UserConfig, env: NodeJS.ProcessEnv) {
  assertApiKey(key)
  return writeUserConfig({ ...(await readUserConfig(env)), ...entries }, env)
}

async function writeUserConfig(config: UserConfig, env: NodeJS.ProcessEnv) {
  const path = userConfigPath(env)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
  // `mode` only applies when the file is created.
  await chmod(path, 0o600)
  return path
}

/**
 * The API base URL, from `--api-url`, then `CORELOOM_UML_API_URL`, then the manifest, then the
 * instance `login` made the default. Every instance is self-hosted: there is no built-in one.
 */
export async function resolveApiUrl(
  flag: string | undefined,
  fromManifest: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const raw =
    flag?.trim() ||
    env[API_URL_ENV]?.trim() ||
    fromManifest?.trim() ||
    (await readUserConfig(env)).defaultApiUrl
  if (!raw) {
    throw new CliError(
      'No Coreloom UML instance: run "coreloom-uml login", or pass --api-url <url> ' +
        `(or set ${API_URL_ENV}).`,
    )
  }
  return normalizeApiUrl(raw)
}

export function normalizeApiUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new CliError(`Invalid API URL: ${raw}`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new CliError(`The API URL must use http or https: ${raw}`)
  }
  if (url.username || url.password) {
    throw new CliError('The API URL must not carry credentials.')
  }
  url.search = ''
  url.hash = ''
  return url.toString().replace(/\/+$/, '')
}
