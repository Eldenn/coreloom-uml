import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CORELOOM_UML_TOOL, isMcpTool, needsValues, ToolKind } from '@coreloom-uml/catalog'
import type { FetchLike } from './api.ts'
import type { Io } from './io.ts'
import { resolveSecretsKey } from './settings.ts'
import { type ConfigTool, fetchConfigTools } from './tools-api.ts'

/** Where `status --env-example` adds the variables the APIs read. */
export const ENV_EXAMPLE_FILE = '.env.example'

/** The names a `.env`-style text sets, commented out or not (`# NAME=` documents one too). */
function namesIn(text: string): Set<string> {
  const names = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    const name = /^\s*#?\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1]
    if (name) names.add(name)
  }
  return names
}

/**
 * Adds to `.env.example` the variables the APIs read that it does not list yet, names only, each
 * after a comment naming its tool. Answers the names added.
 */
async function addToEnvExample(root: string, apis: ConfigTool[]): Promise<string[]> {
  const path = join(root, ENV_EXAMPLE_FILE)
  let text = ''
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const listed = namesIn(text)
  const lines: string[] = []
  const added: string[] = []
  for (const { tool } of apis) {
    const names = tool.env.map((variable) => variable.name).filter((name) => !listed.has(name))
    if (names.length === 0) continue
    lines.push(`# ${tool.name} (${tool.slug}), read by the agent: never commit a value.`)
    for (const name of names) {
      lines.push(`${name}=`)
      listed.add(name)
      added.push(name)
    }
  }
  if (lines.length === 0) return []
  const separator = text === '' ? '' : text.endsWith('\n') ? '\n' : '\n\n'
  await writeFile(path, `${text}${separator}${lines.join('\n')}\n`, 'utf8')
  return added
}

/**
 * What the tools of the conventions still lack, names only, never a value: the servers whose
 * required variables have no value in Coreloom UML (they do not start), the secrets key `mcp run`
 * needs, and the variables the APIs read from the environment that it does not hold. With
 * `envExample`, those variables are added to `.env.example`.
 */
export async function toolsStatus(options: {
  root: string
  io: Io
  apiUrl: string
  apiKey: string
  configId: number
  env: NodeJS.ProcessEnv
  envExample?: boolean
  fetch?: FetchLike
}): Promise<void> {
  const { io, env } = options
  const tools = await fetchConfigTools({
    apiUrl: options.apiUrl,
    apiKey: options.apiKey,
    configId: options.configId,
    ...(options.fetch && { fetch: options.fetch }),
  })
  if (tools.length === 0) {
    if (options.envExample) io.log(`\nNo tool: ${ENV_EXAMPLE_FILE} left as it is.`)
    return
  }

  const servers = tools.filter(
    ({ tool }) => isMcpTool(tool) && (needsValues(tool) || tool.slug === CORELOOM_UML_TOOL.slug),
  )
  const apis = tools.filter(({ tool }) => tool.kind === ToolKind.Api)
  io.log('\nTools:')
  for (const { tool, valueNames } of tools) {
    if (tool.kind === ToolKind.Api) {
      const unset = tool.env.filter((variable) => !env[variable.name]?.trim())
      io.log(
        unset.length === 0
          ? `  ready         ${tool.slug} (API)`
          : `  not in env    ${tool.slug} (API): ${unset.map((variable) => variable.name).join(', ')}`,
      )
      continue
    }
    if (tool.kind === ToolKind.Cli) {
      // Not `ready`: whether it is installed and signed in is not known here.
      io.log(`  command       ${tool.slug}`)
      continue
    }
    const missing = tool.env.filter(
      (variable) => variable.required && !valueNames.includes(variable.name),
    )
    io.log(
      missing.length === 0
        ? `  ready         ${tool.slug}`
        : `  no value      ${tool.slug}: ${missing.map((variable) => variable.name).join(', ')}`,
    )
  }

  if (
    servers.some(({ tool, valueNames }) =>
      tool.env.some((variable) => variable.required && !valueNames.includes(variable.name)),
    )
  ) {
    io.log('A server without its values does not start: enter them in the Tools card.')
  }
  if (servers.length > 0 && !(await resolveSecretsKey(env))) {
    io.log(
      'No secrets key: the servers above do not start. Store an API key with the secrets ability ' +
        'alone with "coreloom-uml config set-key --secrets".',
    )
  }
  if (apis.some(({ tool }) => tool.env.some((variable) => !env[variable.name]?.trim()))) {
    io.log('An API reads its variables from the environment the agent runs in.')
  }

  if (!options.envExample) return
  if (apis.length === 0) {
    io.log(`No API reads a variable: ${ENV_EXAMPLE_FILE} left as it is.`)
    return
  }
  const added = await addToEnvExample(options.root, apis)
  io.log(
    added.length > 0
      ? `Added to ${ENV_EXAMPLE_FILE}: ${added.join(', ')}.`
      : `${ENV_EXAMPLE_FILE} already lists every variable the APIs read.`,
  )
}
