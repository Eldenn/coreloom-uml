import { CliError, ExitCode } from './errors.ts'
import type { Io } from './io.ts'
import { findManifestRoot, readManifest } from './manifest.ts'
import { resolveApiUrl, storeApiKey, storeSecretsKey } from './settings.ts'
import { isSecureUrl } from './tools-api.ts'

export type SetKeyOptions = {
  io: Io
  /** The key `mcp run` reads tool values with, kept apart from the other one. */
  secrets?: boolean
  /** With `secrets`: the API it is for (else `CORELOOM_UML_API_URL`, else the manifest's). */
  apiUrl?: string
  cwd?: string
  env?: NodeJS.ProcessEnv
}

/** The API a secrets key is stored for: it will never be sent anywhere else. */
async function secretsApiUrl(options: SetKeyOptions, env: NodeJS.ProcessEnv): Promise<string> {
  const root = options.cwd ? await findManifestRoot(options.cwd) : null
  const manifest = root ? await readManifest(root) : null
  const apiUrl = await resolveApiUrl(options.apiUrl, manifest?.apiUrl, env)
  if (!isSecureUrl(apiUrl)) {
    throw new CliError(`Tool values are only read over HTTPS, and ${apiUrl} is not.`)
  }
  return apiUrl
}

/**
 * `config set-key`: reads the key on standard input (or asks for it, hidden, in a terminal) and
 * stores it in the user configuration file, mode 0600. Never from an argument. With `secrets`, it
 * is stored with the API it is for, and `mcp run` sends it nowhere else.
 */
export async function setKey(options: SetKeyOptions): Promise<ExitCode> {
  const { io } = options
  const env = options.env ?? process.env
  if (options.apiUrl && !options.secrets) {
    throw new CliError('--api-url is only read with --secrets.')
  }
  const apiUrl = options.secrets ? await secretsApiUrl(options, env) : null
  const what = apiUrl ? `API key with the secrets ability for ${apiUrl} (clu_…)` : 'API key (clu_…)'
  const raw = io.interactive ? await io.secret(what) : await io.readStdin()
  const key = raw.trim()
  if (!key) throw new CliError('No key read.')
  if (apiUrl) {
    const path = await storeSecretsKey(key, apiUrl, env)
    io.log(`Key stored in ${path}, for "coreloom-uml mcp run" with ${apiUrl} only.`)
  } else {
    const path = await storeApiKey(key, env)
    io.log(`Key stored in ${path}.`)
  }
  return ExitCode.Ok
}
