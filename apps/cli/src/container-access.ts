import {
  CONTAINER_IMAGE,
  CONTAINER_USER,
  type ContainerGithubAccess,
  containerGithubAccess,
  DEVCONTAINER_FILE,
} from '@coreloom-uml/catalog'
import type { FetchLike, Generation } from './api.ts'
import { githubBrowserLogin } from './browser-login.ts'
import { CliError } from './errors.ts'
import type { Io } from './io.ts'
import { MANIFEST_FILE } from './manifest.ts'
import type { CommandResult, CommandRunner } from './run-command.ts'
import { API_URL_ENV, githubKeyOf, githubLoginFiles, listInstances } from './settings.ts'
import { getJson, isRecord, isSecureUrl } from './tools-api.ts'

/** Where the helper containers see the volume. */
const MOUNT = '/access'

/** Reads `config.json` on the first line and `gitconfig` after it, so the key is in no argument. */
const WRITE = [
  'umask 077',
  `cd ${MOUNT}`,
  'IFS= read -r config',
  'rm -f config.json gitconfig',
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

type Docker = (args: readonly string[], input?: string) => Promise<CommandResult>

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
  // In that container already: it holds its own key, and has no Docker.
  if (options.env[API_URL_ENV]?.trim() === access.apiUrl) return
  try {
    await connect(options, access, generation.projectId)
  } catch (error) {
    if (!(error instanceof CliError)) throw error
    io.warn(`\nThe development container was not signed in to GitHub: ${error.message}`)
    io.warn(`Run "coreloom-uml pull" again, or ${IN_CONTAINER}.`)
  }
}

async function connect(
  options: ContainerAccessOptions,
  access: ContainerGithubAccess,
  projectId: number,
): Promise<void> {
  const { io, apiUrl, run } = options
  const docker: Docker = (args, input) =>
    run('docker', args, { cwd: process.cwd(), ...(input !== undefined && { input }) })

  if (!(await isChosenInstance(options))) {
    throw new CliError(
      `only ${MANIFEST_FILE} names ${apiUrl}. Connect to it first with "coreloom-uml login --api-url ${apiUrl}".`,
    )
  }
  if (!isSecureUrl(apiUrl) || !isSecureUrl(access.apiUrl)) {
    throw new CliError(`GitHub tokens are only asked for over HTTPS, and ${apiUrl} is not.`)
  }
  const stored = await readVolume(docker, access.volume)
  const current = githubKeyOf(stored)
  if (current?.apiUrl === access.apiUrl && (await isAccepted(current.key, options))) {
    io.log('\nThe development container is signed in to GitHub.')
    return
  }
  if (!options.ask) {
    throw new CliError('that takes your approval in a browser, from a terminal and without --yes.')
  }
  await requireImage(docker, io)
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
  const written = await docker(
    helper(access.volume, ['--interactive'], ['sh', '-c', WRITE]),
    `${JSON.stringify(config)}\n${identity}`,
  )
  if (written.code !== 0) {
    throw new CliError(
      `Docker could not store the key (${reason(written)}). Revoke it in the app, under Settings, API keys.`,
    )
  }
  io.log(
    'Signed in to GitHub, for every development container of this project on this machine, for 90 days.',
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
  '--network=none',
  ...flags,
  `--volume=${volume}:${MOUNT}`,
  `--entrypoint=${entrypoint}`,
  CONTAINER_IMAGE,
  ...args,
]

/** What the volume's `config.json` holds; empty when there is no volume or no such file. */
async function readVolume(docker: Docker, volume: string): Promise<Record<string, unknown>> {
  // Listed first: running a container would create the volume, and may download the image.
  const listed = await docker(['volume', 'ls', '--quiet', `--filter=name=${volume}`])
  if (listed.code === null) throw new CliError('Docker was not found here.')
  if (listed.code !== 0) throw new CliError(`Docker did not answer (${reason(listed)}).`)
  if (!listed.stdout.split(/\r?\n/).includes(volume)) return {}
  const read = await docker(helper(volume, [], ['cat', `${MOUNT}/config.json`]))
  if (read.code !== 0) return {}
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
  return response.status !== 401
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
