import { spawn } from 'node:child_process'
import { constants } from 'node:os'
import type { Readable, Writable } from 'node:stream'
import { type AgentTool, serverCommand, TOOL_SLUG, ToolKind } from '@coreloom-uml/catalog'
import type { FetchLike } from './api.ts'
import { CliError, ExitCode } from './errors.ts'
import type { Io } from './io.ts'
import { findManifestRoot, MANIFEST_FILE, readManifest } from './manifest.ts'
import { bridgeHttp } from './mcp-bridge.ts'
import { normalizeApiUrl, resolveSecretsKey } from './settings.ts'
import { fetchToolLaunch, isSecureUrl } from './tools-api.ts'

export type McpRunOptions = {
  cwd: string
  slug: string
  io: Io
  env?: NodeJS.ProcessEnv
  fetch?: FetchLike
  /** The coding tool's end of the protocol: the process's own standard input and output. */
  input?: Readable
  output?: Writable
}

/** The path of the built-in server under the instance's API. */
export const BUILTIN_MCP_PATH = '/mcp'

/** What each package registry needs on the machine, for the message when it is missing. */
const COMMAND_HINTS: Record<string, string> = {
  npx: 'Node.js',
  uvx: 'uv (https://docs.astral.sh/uv/)',
  docker: 'Docker',
}

/**
 * Starts a local server with the values in its own environment only, wired to the coding tool's
 * standard input and output, and answers its exit code. Signals the coding tool sends to stop the
 * server are passed on.
 */
async function runLocal(
  tool: Extract<AgentTool, { kind: typeof ToolKind.McpStdio }>,
  values: Record<string, string>,
  env: NodeJS.ProcessEnv,
): Promise<number> {
  const { command, args } = serverCommand(tool, Object.keys(values))
  const child = spawn(command, args, {
    env: { ...env, ...values },
    stdio: 'inherit',
  })
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
  const forward = (signal: NodeJS.Signals) => child.kill(signal)
  for (const signal of signals) process.on(signal, forward)
  try {
    return await new Promise<number>((resolve, reject) => {
      child.once('error', (error: NodeJS.ErrnoException) => {
        const needed = COMMAND_HINTS[command]
        reject(
          new CliError(
            error.code === 'ENOENT'
              ? `Could not start ${tool.slug}: ${command} was not found${needed ? `. Install ${needed}` : ''}.`
              : `Could not start ${tool.slug}: ${error.message}`,
          ),
        )
      })
      // A server stopped by a signal exits as a shell reports it: 128 plus the signal's number.
      child.once('exit', (code, signal) =>
        resolve(code ?? 128 + (signal ? (constants.signals[signal] ?? 0) : 0)),
      )
    })
  } finally {
    for (const signal of signals) process.off(signal, forward)
  }
}

/**
 * `mcp run <slug>`: what every settings file starts a server that needs values with. Reads the
 * server, as the pulled generation froze it, and its values from the API, with the secrets key and
 * only from the API that key was stored for; then starts it with the values in its environment,
 * or, for a remote server, bridges standard input and output to it, adding the headers. The
 * values stay in memory: nothing is written, and the coding tool's environment never holds them.
 * Standard output belongs to the protocol: every message goes to standard error.
 */
export async function mcpRun(options: McpRunOptions): Promise<number> {
  const env = options.env ?? process.env
  if (!TOOL_SLUG.test(options.slug)) throw new CliError(`Invalid tool: ${options.slug}`)
  const root = await findManifestRoot(options.cwd)
  const manifest = root ? await readManifest(root) : null
  if (!manifest) {
    throw new CliError(
      `No ${MANIFEST_FILE} in ${options.cwd} or above: run "coreloom-uml pull" in the repository first.`,
    )
  }
  if (!('configId' in manifest)) {
    throw new CliError(
      `${MANIFEST_FILE} names a project, not the conventions: run "coreloom-uml pull" again.`,
    )
  }
  const secrets = await resolveSecretsKey(env)
  if (!secrets) {
    throw new CliError(
      'No secrets key: create an API key with the secrets ability alone on your account page, then ' +
        'store it with "coreloom-uml config set-key --secrets". It is never read from the environment.',
    )
  }
  if (manifest.apiUrl && normalizeApiUrl(manifest.apiUrl) !== secrets.apiUrl) {
    throw new CliError(
      `${MANIFEST_FILE} names ${manifest.apiUrl}, and the secrets key is for ${secrets.apiUrl}: ` +
        'the key is not sent elsewhere. Store a key for this API with "coreloom-uml config set-key --secrets".',
    )
  }

  const launch = await fetchToolLaunch({
    apiUrl: secrets.apiUrl,
    secretsKey: secrets.key,
    configId: manifest.configId,
    generationId: manifest.generationId,
    slug: options.slug,
    ...(options.fetch && { fetch: options.fetch }),
  })
  if (launch.missing.length > 0) {
    throw new CliError(
      `${launch.tool.slug} does not start: ${launch.missing.join(', ')} ${launch.missing.length > 1 ? 'have' : 'has'} ` +
        'no value. Enter it in the Tools card of the agent conventions.',
    )
  }

  const { tool } = launch
  if (tool.kind === ToolKind.McpStdio) return runLocal(tool, launch.values, env)

  const url = tool.url ?? `${secrets.apiUrl}${BUILTIN_MCP_PATH}`
  if (!isSecureUrl(url)) throw new CliError(`${tool.slug} is not reached over HTTPS: ${url}`)
  const headers: Record<string, string> = {}
  for (const header of tool.headers) {
    const value = launch.values[header.env]
    if (value !== undefined) headers[header.name] = `${header.prefix}${value}`
  }
  await bridgeHttp({
    url,
    headers,
    input: options.input ?? process.stdin,
    output: options.output ?? process.stdout,
    warn: (message) => options.io.warn(`${tool.slug}: ${message}`),
    ...(options.fetch && { fetch: options.fetch }),
  })
  return ExitCode.Ok
}
