import { homedir } from 'node:os'
import {
  CONTAINER_IMAGE,
  CONTAINER_USER,
  type ContainerGithubAccess,
  containerGithubAccess,
  DEVCONTAINER_FILE,
  projectGithubAccess,
} from '@coreloom-uml/catalog'
import type { FetchLike, Generation } from './api.ts'
import { githubBrowserLogin } from './browser-login.ts'
import { CliError } from './errors.ts'
import type { Io } from './io.ts'
import { MANIFEST_FILE } from './manifest.ts'
import { printable } from './printable.ts'
import type { CommandResult, CommandRunner } from './run-command.ts'
import { API_URL_ENV, githubLoginFiles, isApiKey, listInstances } from './settings.ts'
import { getJson, isRecord, isSecureUrl } from './tools-api.ts'

/** Where the helper containers see the volume. */
const MOUNT = '/access'

/**
 * What an agent in the container left there is not trusted: a link or a pipe is no key, and only
 * the start of a file is read.
 */
export const READ = [
  `cd ${MOUNT}`,
  '{ [ -f config.json ] && [ ! -L config.json ] || exit 0; }',
  'head -c 65536 config.json',
].join(' && ')
const READ_TIMEOUT_MS = 30_000

/** Reads `config.json` on the first line and `gitconfig` after it, so the key is in no argument. */
export const WRITE = [
  'umask 077',
  `cd ${MOUNT}`,
  'IFS= read -r config',
  'rm -rf config.json gitconfig',
  `printf '%s\\n' "$config" >config.json`,
  'cat >gitconfig',
  `chown -hR ${CONTAINER_USER}:${CONTAINER_USER} .`,
].join(' && ')

const IN_CONTAINER = 'run "coreloom-uml login --github" in the container'

export type ContainerAccessOptions = {
  io: Io
  env: NodeJS.ProcessEnv
  generation: Generation
  /** The instance the generation came from, as this machine reaches it. */
  apiUrl: string
  /** The person named the instance on the command line. */
  named: boolean
  /** Whether the browser may be opened and waited for. */
  ask: boolean
  run: CommandRunner
  fetch?: FetchLike
}

type Docker = (
  args: readonly string[],
  options?: { input?: string; timeoutMs?: number },
) => Promise<CommandResult>

/**
 * Signs the development container of a pulled generation in to GitHub, through the Docker volume it
 * keeps its key in: nothing to do while the instance accepts the key there. The files are already
 * written, so a failure is only a warning.
 */
export async function connectContainer(options: ContainerAccessOptions): Promise<void> {
  const { io, generation } = options
  const file = generation.files.find(({ path }) => path === DEVCONTAINER_FILE)
  const access = file ? containerGithubAccess(file.content) : null
  if (!access || generation.projectId === null) return
  try {
    await connect(options, access, generation.projectId)
  } catch (error) {
    if (!(error instanceof CliError)) throw error
    io.warn(`\nThe development container was not signed in to GitHub: ${printable(error.message)}`)
    io.warn(`Run "coreloom-uml pull" again, or ${IN_CONTAINER}.`)
  }
}

async function connect(
  options: ContainerAccessOptions,
  access: ContainerGithubAccess,
  projectId: number,
): Promise<void> {
  const { io, apiUrl, run } = options
  // Not from the repository's folder, where Windows would look for a `docker.exe` first.
  const docker: Docker = (args, extra) => run('docker', args, { cwd: homedir(), ...extra })

  if (!(await isChosenInstance(options))) {
    throw new CliError(
      `only ${MANIFEST_FILE} names ${apiUrl}. Connect to it first with "coreloom-uml login --api-url ${apiUrl}".`,
    )
  }
  if (!isSecureUrl(apiUrl)) {
    throw new CliError(`GitHub tokens are only asked for over HTTPS, and ${apiUrl} is not.`)
  }
  // The files come from the instance, which must not reach the key of another one or project.
  const expected = projectGithubAccess(apiUrl, projectId)
  if (access.volume !== expected?.volume || access.apiUrl !== expected.apiUrl) {
    throw new CliError(
      `the files are for project ${projectId} on ${apiUrl}, but their container uses ${access.apiUrl} and the volume ${access.volume}. Pull from the address the instance has in API_URL.`,
    )
  }
  const listed = await docker(['volume', 'ls', '--quiet', `--filter=name=${access.volume}`])
  if (listed.code === null) {
    // In that container already: it has no Docker, and signs itself in.
    if (options.env[API_URL_ENV]?.trim() === access.apiUrl) return
    throw new CliError('Docker was not found here.')
  }
  if (listed.code !== 0) throw new CliError(`Docker did not answer (${reason(listed)}).`)
  const exists = listed.stdout.split(/\r?\n/).includes(access.volume)
  if (exists) await requireImage(docker, io)
  const stored = exists ? await readVolume(docker, access.volume) : {}
  const { githubKey } = stored
  if (
    typeof githubKey === 'string' &&
    isApiKey(githubKey) &&
    stored.githubApiUrl === access.apiUrl &&
    (await isAccepted(githubKey, options))
  ) {
    io.log('\nThe development container is signed in to GitHub.')
    return
  }
  if (!options.ask) {
    throw new CliError('that takes your approval in a browser, from a terminal and without --yes.')
  }
  if (!exists) await requireImage(docker, io)
  io.log(
    '\nSigning the development container in to GitHub. Your files are written: Ctrl+C skips this.',
  )
  const { secret, git } = await githubBrowserLogin({
    apiUrl,
    io,
    projectId,
    run,
    ...(options.fetch && { fetch: options.fetch }),
  })
  const { config, identity } = githubLoginFiles({ key: secret, apiUrl: access.apiUrl, git }, stored)
  const written = await docker(helper(access.volume, ['--interactive'], ['sh', '-c', WRITE]), {
    input: `${JSON.stringify(config)}\n${identity}`,
  })
  if (written.code !== 0) {
    throw new CliError(
      `Docker could not store the key (${reason(written)}). Revoke it in the app, under Settings, API keys.`,
    )
  }
  io.log(
    'Signed in to GitHub, for every development container of this project on this machine, for 90 days, on the repository you chose.',
  )
}

/** Whether the person chose this instance: a committed manifest must not send them to sign in elsewhere. */
async function isChosenInstance({ env, apiUrl, named }: ContainerAccessOptions): Promise<boolean> {
  return (
    named || Boolean(env[API_URL_ENV]?.trim()) || (await listInstances(env)).urls.includes(apiUrl)
  )
}

/** The arguments of a throwaway container that sees the volume and nothing else. */
const helper = (volume: string, flags: readonly string[], [entrypoint = '', ...args]: string[]) => [
  'run',
  '--rm',
  '--init',
  '--network=none',
  ...flags,
  `--volume=${volume}:${MOUNT}`,
  `--entrypoint=${entrypoint}`,
  CONTAINER_IMAGE,
  ...args,
]

/** What the volume's `config.json` holds; empty without a usable one. */
async function readVolume(docker: Docker, volume: string): Promise<Record<string, unknown>> {
  const read = await docker(helper(volume, [], ['sh', '-c', READ]), { timeoutMs: READ_TIMEOUT_MS })
  if (read.code !== 0) throw new CliError(`Docker could not read its volume (${reason(read)}).`)
  try {
    const value = JSON.parse(read.stdout) as unknown
    return isRecord(value) ? value : {}
  } catch {
    return {}
  }
}

/**
 * Whether the instance still accepts the key. It opens nothing but GitHub tokens, so any other route
 * refuses it with a 403, and with a 401 once it expired or was revoked: no token is spent to know.
 */
async function isAccepted(key: string, { apiUrl, fetch: doFetch }: ContainerAccessOptions) {
  const { response } = await getJson(
    `${apiUrl}/agent-configs?perPage=1`,
    apiUrl,
    key,
    doFetch ?? fetch,
  )
  if (response.status === 403) return true
  // A key accepted there is an ordinary one, which gets no GitHub token.
  if (response.status === 401 || response.ok) return false
  throw new CliError(`${apiUrl} could not check the key (HTTP ${response.status}).`)
}

/** Downloads the image before asking for an approval that would otherwise be lost. */
async function requireImage(docker: Docker, io: Io): Promise<void> {
  if ((await docker(['image', 'inspect', '--format=ok', CONTAINER_IMAGE])).code === 0) return
  io.log("\nDownloading the development container's image, which it needs anyway…")
  const pulled = await docker(['pull', '--quiet', CONTAINER_IMAGE])
  if (pulled.code !== 0) throw new CliError(`Docker could not download it (${reason(pulled)}).`)
}

/** The last line of what Docker said, which holds no secret: the key is only on standard input. */
const reason = ({ stderr, code }: CommandResult) =>
  stderr.trim().split('\n').at(-1)?.trim() || `code ${String(code)}`
