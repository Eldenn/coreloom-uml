import { HOOKS_DIRECTORY } from '@coreloom-uml/catalog'
import { describeSource, type FetchLike, fetchLatestGeneration } from './api.ts'
import { CliError, ExitCode } from './errors.ts'
import { listConfigs } from './instance.ts'
import type { Io } from './io.ts'
import { MANIFEST_FILE, readManifest } from './manifest.ts'
import { isHook } from './plan.ts'
import { type CommandRunner, runCommand } from './run-command.ts'
import { API_KEY_ENV, resolveApiKey, resolveApiUrl } from './settings.ts'

export type DoctorOptions = {
  cwd: string
  io: Io
  apiUrl?: string
  env?: NodeJS.ProcessEnv
  fetch?: FetchLike
  run?: CommandRunner
  /** The running Node.js version (`process.versions.node`). */
  nodeVersion?: string
}

/** The oldest Node.js major the CLI runs on (`engines` in package.json). */
const NODE_MAJOR_MIN = 22

const MARK = { ok: '✔', warn: '!', fail: '✖' } as const
type Level = keyof typeof MARK

/** The message of a `CliError`; anything else is a bug and is thrown again. */
function reason(error: unknown): string {
  if (error instanceof CliError) return error.message
  throw error
}

/**
 * `doctor`: checks, one line each, what the other commands need (Node.js, the instance, the key
 * and what it opens, the repository's manifest and generation, Git's hooks path) and says how to
 * fix what fails. Never writes. Exits with 1 when a check fails, 0 otherwise (warnings included).
 */
export async function doctor(options: DoctorOptions): Promise<ExitCode> {
  const { io, cwd } = options
  const env = options.env ?? process.env
  let failed = false
  const report = (level: Level, message: string) => {
    if (level === 'fail') failed = true
    io.log(`${MARK[level]} ${message}`)
  }

  const node = options.nodeVersion ?? process.versions.node
  if (Number(node.split('.')[0]) >= NODE_MAJOR_MIN) report('ok', `Node.js ${node}`)
  else report('fail', `Node.js ${node}: ${NODE_MAJOR_MIN} or newer is needed.`)

  const manifest = await readManifest(cwd).catch((error) => {
    report('fail', reason(error))
    return null
  })

  let apiUrl: string | null = null
  try {
    apiUrl = await resolveApiUrl(options.apiUrl, manifest?.apiUrl, env)
    report('ok', `Instance: ${apiUrl}`)
  } catch (error) {
    report('fail', reason(error))
  }

  const apiKey = apiUrl ? await resolveApiKey(env, apiUrl) : null
  if (apiUrl && !apiKey) {
    report('fail', `No API key for ${apiUrl}: run "coreloom-uml login" (or export ${API_KEY_ENV}).`)
  }
  const connection =
    apiUrl && apiKey ? { apiUrl, apiKey, ...(options.fetch && { fetch: options.fetch }) } : null
  if (connection) {
    try {
      const configs = await listConfigs(connection)
      const from = env[API_KEY_ENV]?.trim() ? ` (from ${API_KEY_ENV})` : ''
      report('ok', `API key accepted${from}: ${configs.length} agent convention(s) reachable.`)
    } catch (error) {
      report('fail', reason(error))
    }
  }

  if (!manifest) {
    report('warn', `No ${MANIFEST_FILE} here: run "coreloom-uml init" to set this repository up.`)
  } else {
    report(
      'ok',
      `Repository follows ${describeSource(manifest)}, generation #${manifest.generationId}.`,
    )
    if (connection) {
      try {
        const latest = await fetchLatestGeneration({ ...connection, source: manifest })
        if (latest.id === manifest.generationId)
          report('ok', 'Up to date with the latest generation.')
        else report('warn', `A newer generation exists (#${latest.id}): run "coreloom-uml pull".`)
      } catch (error) {
        report('fail', reason(error))
      }
    }
    if (manifest.files.some((file) => isHook(file.path))) {
      const result = await (options.run ?? runCommand)(
        'git',
        ['config', '--get', 'core.hooksPath'],
        { cwd, timeoutMs: 10_000 },
      )
      if (result.stdout.trim() === HOOKS_DIRECTORY) report('ok', 'Git runs the hooks.')
      else {
        report(
          'warn',
          `Git does not run the hooks of ${HOOKS_DIRECTORY}/: git config core.hooksPath ${HOOKS_DIRECTORY}`,
        )
      }
    }
  }

  io.log(failed ? '\nSome checks failed.' : '\nAll good.')
  return failed ? ExitCode.Error : ExitCode.Ok
}
