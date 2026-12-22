import { spawn } from 'node:child_process'
import { constants } from 'node:os'
import type { Readable, Writable } from 'node:stream'
import { errorMessage, type FetchLike } from './api.ts'
import { githubBrowserLogin } from './browser-login.ts'
import { CliError, ExitCode } from './errors.ts'
import type { Io } from './io.ts'
import { findManifestRoot, MANIFEST_FILE, readManifest } from './manifest.ts'
import { printable } from './printable.ts'
import { type CommandRunner, runCommand } from './run-command.ts'
import { resolveApiUrl, resolveGithubKey, storeGithubKey, storeGitIdentity } from './settings.ts'
import { failure, isRecord, isSecureUrl, requestJson, unexpected } from './tools-api.ts'

const SIGN_IN = 'run "coreloom-uml login --github"'

/** Variables `gh` would read a token from besides `GH_TOKEN`, or before it for another host. */
const OTHER_TOKEN_VARIABLES = ['GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']

function assertSecure(apiUrl: string): void {
  if (!isSecureUrl(apiUrl)) {
    throw new CliError(`GitHub tokens are only asked for over HTTPS, and ${apiUrl} is not.`)
  }
}

/**
 * Asks for a GitHub token limited to the repository the key was approved for. The key goes only to
 * the API it was stored with: the manifest, a flag and the environment are the agent's to change.
 */
async function fetchGithubToken(env: NodeJS.ProcessEnv, doFetch: FetchLike): Promise<string> {
  const stored = await resolveGithubKey(env)
  if (!stored) throw new CliError(`Not signed in to GitHub: ${SIGN_IN}.`)
  const { apiUrl, key } = stored
  assertSecure(apiUrl)
  const { response, body } = await requestJson(
    'POST',
    `${apiUrl}/github/agent-token`,
    apiUrl,
    key,
    doFetch,
  )
  if (response.status === 401) {
    throw new CliError(`The GitHub sign-in expired or was revoked: ${SIGN_IN} again.`)
  }
  if (!response.ok) {
    const reason = response.status >= 400 ? errorMessage(body) : null
    throw reason ? new CliError(reason) : failure(response, body, apiUrl)
  }
  const token = isRecord(body) ? body.token : null
  // A line feed in it would add an attribute to what Git reads.
  if (typeof token !== 'string' || !/^[\x21-\x7e]+$/.test(token)) throw unexpected(apiUrl)
  return token
}

/**
 * The command of `github run <command> [arguments]`, read before the command line parser, which
 * would answer a `--help` meant for the command and drop a `--no-…`. Null for anything else.
 */
export function githubRunArgs(argv: readonly string[]): { command: string; args: string[] } | null {
  const [group, subCommand, command, ...args] = argv
  if (group !== 'github' || subCommand !== 'run' || !command || command.startsWith('-')) return null
  return { command, args }
}

/**
 * `github run`: starts a command, `gh` as a rule, with a new token in its environment only, passes
 * it the signals this process gets, and answers its exit code.
 */
export async function githubRun(options: {
  command: string
  args: readonly string[]
  env?: NodeJS.ProcessEnv
  fetch?: FetchLike
}): Promise<number> {
  const { command, args } = options
  const env = options.env ?? process.env
  const token = await fetchGithubToken(env, options.fetch ?? fetch)
  const inherited = Object.entries(env).filter(([name]) => !OTHER_TOKEN_VARIABLES.includes(name))
  const child = spawn(command, args, {
    env: {
      ...Object.fromEntries(inherited),
      GH_TOKEN: token,
      GH_PROMPT_DISABLED: '1',
      GH_NO_UPDATE_NOTIFIER: '1',
    },
    stdio: 'inherit',
  })
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
  const forward = (signal: NodeJS.Signals) => child.kill(signal)
  for (const signal of signals) process.on(signal, forward)
  try {
    return await new Promise<number>((resolve, reject) => {
      child.once('error', (error: NodeJS.ErrnoException) =>
        reject(
          new CliError(
            error.code === 'ENOENT'
              ? `Could not start ${command}: ${command} was not found. Install it, or check its path.`
              : `Could not start ${command}: ${error.message}`,
          ),
        ),
      )
      // A command stopped by a signal exits as a shell reports it: 128 plus the signal's number.
      child.once('exit', (code, signal) =>
        resolve(code ?? 128 + (signal ? constants.signals[signal] : 0)),
      )
    })
  } finally {
    for (const signal of signals) process.off(signal, forward)
  }
}

/**
 * The `key=value` lines Git sends a credential helper, up to a blank line or the end. Lines end with
 * a line feed only: one split at a carriage return could pass another host for github.com.
 */
async function readAttributes(input: Readable): Promise<Map<string, string>> {
  let text = ''
  input.setEncoding('utf8')
  for await (const chunk of input) {
    text += chunk
    if (/(^|\n)\n/.test(text)) break
  }
  const attributes = new Map<string, string>()
  for (const line of text.split('\n')) {
    if (!line) break
    const [name = ''] = line.split('=', 1)
    attributes.set(name, line.slice(name.length + 1))
  }
  return attributes
}

/**
 * `github credential`: Git's credential helper (gitcredentials(7)). Answers `get` for
 * https://github.com, and stays silent for anything else, `store` and `erase` included. Without a
 * token, `quit` stops Git there: it would otherwise ask for a password nobody has.
 */
export async function githubCredential(options: {
  operation: string
  env?: NodeJS.ProcessEnv
  fetch?: FetchLike
  input?: Readable
  output?: Writable
}): Promise<ExitCode> {
  const output = options.output ?? process.stdout
  // Read whatever the operation: Git is writing them.
  const asked = await readAttributes(options.input ?? process.stdin)
  if (
    options.operation !== 'get' ||
    asked.get('protocol') !== 'https' ||
    asked.get('host') !== 'github.com'
  ) {
    return ExitCode.Ok
  }
  let token: string
  try {
    token = await fetchGithubToken(options.env ?? process.env, options.fetch ?? fetch)
  } catch (error) {
    output.write('quit=1\n')
    throw error
  }
  output.write(`username=x-access-token\npassword=${token}\n`)
  return ExitCode.Ok
}

/**
 * `login --github`: gets, through the browser, a key that only opens GitHub tokens for one
 * repository, and the identity commits carry. Stores the key with the API it came from, and leaves
 * the other keys as they are.
 */
export async function githubLogin(options: {
  cwd: string
  io: Io
  apiUrl?: string
  env?: NodeJS.ProcessEnv
  fetch?: FetchLike
  /** Opens the browser (swapped in tests). */
  run?: CommandRunner
  /** The machine's name the page shows (`os.hostname()`). */
  client?: string
}): Promise<ExitCode> {
  const { io } = options
  const env = options.env ?? process.env
  const root = await findManifestRoot(options.cwd)
  const manifest = root ? await readManifest(root) : null
  if (manifest?.projectId === undefined) {
    throw new CliError(
      `No project in ${MANIFEST_FILE}: run "coreloom-uml pull --project <id>" in the repository first.`,
    )
  }
  const apiUrl = await resolveApiUrl(options.apiUrl, manifest.apiUrl, env)
  assertSecure(apiUrl)
  const { secret, git } = await githubBrowserLogin({
    apiUrl,
    io,
    projectId: manifest.projectId,
    run: options.run ?? runCommand,
    ...(options.fetch && { fetch: options.fetch }),
    ...(options.client && { client: options.client }),
  })
  const gitConfig = await storeGitIdentity(git, env)
  const path = await storeGithubKey(secret, apiUrl, env)
  io.log(
    `Signed in to GitHub through ${apiUrl}. Key stored in ${path}, for this instance only. ` +
      `Commit identity written to ${gitConfig}: ${printable(git.name)} <${printable(git.email)}>.`,
  )
  return ExitCode.Ok
}
