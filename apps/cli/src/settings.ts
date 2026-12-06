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
type UserConfig = { apiKey?: string; secretsKey?: string; secretsApiUrl?: string }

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
 * The API key, from `CORELOOM_UML_API_KEY` then the configuration file. Never from an argument,
 * so that it stays out of the shell history.
 */
export async function resolveApiKey(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const fromEnv = env[API_KEY_ENV]?.trim()
  if (fromEnv) return fromEnv
  const stored = (await readUserConfig(env)).apiKey?.trim()
  return stored || null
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
  const path = userConfigPath(env)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const config = { ...(await readUserConfig(env)), ...entries }
  await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
  // `mode` only applies when the file is created.
  await chmod(path, 0o600)
  return path
}

/**
 * The API base URL, from `--api-url`, then `CORELOOM_UML_API_URL`, then the manifest. There is
 * no default: every instance is self-hosted.
 */
export function resolveApiUrl(
  flag: string | undefined,
  fromManifest: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const raw = flag?.trim() || env[API_URL_ENV]?.trim() || fromManifest?.trim()
  if (!raw) {
    throw new CliError(
      `No API URL: pass --api-url <url> or set ${API_URL_ENV} (the address of your Coreloom UML API).`,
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
