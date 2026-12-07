import type { FetchLike } from './api.ts'
import { CliError, ExitCode } from './errors.ts'
import {
  type ConfigSummary,
  type Connection,
  listConfigs,
  listProjects,
  login,
} from './instance.ts'
import type { Io } from './io.ts'
import { MANIFEST_FILE, readManifest } from './manifest.ts'
import { pull } from './pull.ts'
import { resolveApiKey, resolveApiUrl } from './settings.ts'

export type InitOptions = {
  cwd: string
  io: Io
  apiUrl?: string
  dryRun?: boolean
  yes?: boolean
  env?: NodeJS.ProcessEnv
  fetch?: FetchLike
}

/** The instance and its key; logs in first, in a terminal, when either is missing. */
async function connect(options: InitOptions, env: NodeJS.ProcessEnv): Promise<Connection> {
  const fetchOption = options.fetch ? { fetch: options.fetch } : {}
  const apiUrl = await resolveApiUrl(options.apiUrl, undefined, env).catch((error) => {
    if (options.io.interactive && error instanceof CliError) return null
    throw error
  })
  const apiKey = apiUrl ? await resolveApiKey(env, apiUrl) : null
  if (apiUrl && apiKey) return { apiUrl, apiKey, ...fetchOption }
  if (!options.io.interactive) {
    throw new CliError(`No API key for ${apiUrl}: run "coreloom-uml login" first.`)
  }
  options.io.log('Not connected to a Coreloom UML instance yet.')
  return login({
    io: options.io,
    ...(apiUrl && { apiUrl }),
    ...(options.env && { env: options.env }),
    ...fetchOption,
  })
}

/** Which conventions to write: the only ones, else picked from the list in a terminal. */
async function pick(
  options: InitOptions,
  connection: Connection,
  configs: ConfigSummary[],
): Promise<ConfigSummary> {
  const [only] = configs
  if (!only) {
    throw new CliError(
      `No agent conventions on ${connection.apiUrl} yet: create them in the app ` +
        '(Agent conventions), generate their files, then run "coreloom-uml init" again.',
    )
  }
  if (configs.length === 1) return only
  const projects = new Map((await listProjects(connection)).map((p) => [p.id, p.name]))
  const label = (config: ConfigSummary) =>
    config.projectId
      ? (projects.get(config.projectId) ?? `project ${config.projectId}`)
      : 'no project'
  if (!options.io.interactive) {
    const list = configs.map((c) => `  ${c.id}  ${c.name} (${label(c)})`).join('\n')
    throw new CliError(`Several agent conventions: pick one with "pull --config <id>".\n${list}`)
  }
  const chosen = await options.io.select(
    'Which agent conventions should this repository follow?',
    configs.map((config) => ({
      value: String(config.id),
      label: config.name,
      hint: `${label(config)} · #${config.id}`,
    })),
  )
  const found = configs.find((config) => String(config.id) === chosen)
  if (!found) throw new CliError('Nothing picked.')
  return found
}

/**
 * `init`: sets a repository up in one go. Connects to an instance (logging in first when needed),
 * lists the account's agent conventions to pick from, then pulls them, which writes the manifest
 * that every later command reads.
 */
export async function init(options: InitOptions): Promise<ExitCode> {
  const { io, cwd } = options
  const env = options.env ?? process.env
  const manifest = await readManifest(cwd)
  if (manifest) {
    io.log(
      `This repository is already set up (${MANIFEST_FILE}): run "coreloom-uml pull" to update ` +
        'it, or delete that file to start over.',
    )
    return ExitCode.Ok
  }

  const connection = await connect(options, env)
  const config = await pick(options, connection, await listConfigs(connection))
  io.log(`Writing "${config.name}" (#${config.id}) from ${connection.apiUrl}.\n`)

  const code = await pull({
    cwd,
    io,
    apiUrl: connection.apiUrl,
    config: String(config.id),
    ...(options.dryRun && { dryRun: true }),
    ...(options.yes && { yes: true }),
    ...(options.env && { env: options.env }),
    ...(options.fetch && { fetch: options.fetch }),
  })
  if (!options.dryRun) {
    io.log(
      `\nDone. Commit ${MANIFEST_FILE} with the files written; from now on "coreloom-uml pull" ` +
        'updates them, "coreloom-uml status" compares them and "coreloom-uml doctor" checks the setup.',
    )
  }
  return code
}
