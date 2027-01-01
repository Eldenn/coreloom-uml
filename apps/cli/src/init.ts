import type { FetchLike } from './api.ts'
import { CliError, ExitCode } from './errors.ts'
import { type ConfigSummary, type Connection, listConfigs, login } from './instance.ts'
import type { Io } from './io.ts'
import { findManifestFile, MANIFEST_FILE, readManifest } from './manifest.ts'
import { type PullOptions, pull } from './pull.ts'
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

/** Files to write: those of one project that follows the conventions, or made outside any. */
type Choice = {
  value: string
  label: string
  hint: string
  source: Pick<PullOptions, 'config' | 'project'>
}

/** Each project with its conventions, then the conventions no project follows. */
function choicesOf(configs: ConfigSummary[]): Choice[] {
  return [
    ...configs.flatMap((config) =>
      config.projects.map((project) => ({
        value: `${config.id}/${project.id}`,
        label: `${project.name}: ${config.name}`,
        hint: `project #${project.id}`,
        source: { project: String(project.id) },
      })),
    ),
    ...configs
      .filter((config) => config.projects.length === 0)
      .map((config) => ({
        value: String(config.id),
        label: config.name,
        hint: `no project, #${config.id}`,
        source: { config: String(config.id) },
      })),
  ]
}

/** Which files to write: the only ones, else picked from the list in a terminal. */
async function pick(
  options: InitOptions,
  connection: Connection,
  configs: ConfigSummary[],
): Promise<Choice> {
  const choices = choicesOf(configs)
  const [only] = choices
  if (!only) {
    throw new CliError(
      `No agent conventions on ${connection.apiUrl} yet: create them in the app ` +
        '(Agent conventions), generate their files, then run "coreloom-uml init" again.',
    )
  }
  if (choices.length === 1) return only
  if (!options.io.interactive) {
    const list = choices
      .map(({ label, source }) => {
        const flag = source.project ? `--project ${source.project}` : `--config ${source.config}`
        return `  coreloom-uml pull ${flag}  ${label}`
      })
      .join('\n')
    throw new CliError(`Several agent conventions: pick one.\n${list}`)
  }
  const chosen = await options.io.select(
    'Which agent conventions should this repository follow?',
    choices.map(({ value, label, hint }) => ({ value, label, hint })),
  )
  const found = choices.find(({ value }) => value === chosen)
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
      `This repository is already set up (${await findManifestFile(cwd)}): run "coreloom-uml pull" to update ` +
        'it, or delete that file to start over.',
    )
    return ExitCode.Ok
  }

  const connection = await connect(options, env)
  const choice = await pick(options, connection, await listConfigs(connection))
  io.log(`Writing "${choice.label}" (${choice.hint}) from ${connection.apiUrl}.\n`)

  const code = await pull({
    cwd,
    io,
    apiUrl: connection.apiUrl,
    ...choice.source,
    ...(options.dryRun && { dryRun: true }),
    ...(options.yes && { yes: true }),
    ...(options.env && { env: options.env }),
    ...(options.fetch && { fetch: options.fetch }),
  })
  if (!options.dryRun) {
    io.log(
      `\nDone. Commit ${(await findManifestFile(cwd)) ?? MANIFEST_FILE} with the files written; from now on "coreloom-uml pull" ` +
        'updates them, "coreloom-uml status" compares them and "coreloom-uml doctor" checks the setup.',
    )
  }
  return code
}
