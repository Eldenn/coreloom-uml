// What the MCP parts of the targets share: the "live access" recommendations, which say how to
// register the MCP server of a Coreloom UML instance by hand while the owner has not attached it,
// and the helpers that write the servers of the attached tools into each tool's own file.
import { CORELOOM_UML_TOOL, MCP_RUN_COMMAND, type McpServer, mcpServers } from '../tools.ts'
import type { Recommendation, TargetContext } from './types.ts'

/** The name the server is registered under in a tool. */
export const MCP_SERVER_NAME = 'coreloom-uml'
/** A placeholder: the renderer does not know the instance's address. */
export const MCP_SERVER_URL = 'https://<your-coreloom-uml-api>/mcp'
/** The environment variable the CLI already reads the account API key from. */
export const MCP_KEY_ENV = 'CORELOOM_UML_API_KEY'

const INTRO = `AGENTS.md is a copy made when it was generated. If the MCP server is enabled on your Coreloom UML instance, your coding tool can read the current diagrams and conventions instead and, when requirement verdicts are turned on, where the project's requirements stand (\`list_requirement_status\`) and which of them the files it is about to change are linked to (\`requirements_for_paths\`): check them before changing that code. With the code graph turned on, it can also list the processes of the code by module (\`list_processes\`). When the architecture model is open to coding agents, it can also propose changes to the model for your review (\`propose_architecture_change\`) and see the proposals already sent (\`list_architecture_proposals\`). Create an API key with the \`read\` ability on your account page (add \`write\` to let it send proposals), put it in \`${MCP_KEY_ENV}\`, and replace the address below with your instance's API. Or attach the built-in Coreloom UML tool to these conventions: it is then declared for you.`

/** The recommendation of one tool: the shared introduction, then its own way to register. */
export function mcpRecommendation(how: string, language: string, snippet: string) {
  return {
    title: 'Live access through MCP',
    body: `${INTRO} ${how}\n\n\`\`\`${language}\n${snippet}\n\`\`\``,
  }
}

/** The JSON of a tool whose settings file holds an `mcpServers` object. */
export function mcpServersJson(server: Record<string, unknown>): string {
  return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: server } }, null, 2)
}

/** Whether the owner attached Coreloom UML's own server: then no recommendation repeats it. */
export const hasBuiltinServer = ({ tools }: Pick<TargetContext, 'tools'>) =>
  tools.some((tool) => tool.slug === CORELOOM_UML_TOOL.slug)

/** The "live access" recommendation, unless the server is already in the tool's MCP file. */
export function liveAccess(
  context: Pick<TargetContext, 'tools'>,
  recommendation: Omit<Recommendation, 'target'>,
): Omit<Recommendation, 'target'>[] {
  return hasBuiltinServer(context) ? [] : [recommendation]
}

/**
 * One server as a JSON settings file declares it. `type` is written for the tools whose format
 * names the transport (`stdio`, `http`); `httpKey` is the key of a remote server's address.
 */
export function jsonServer(
  server: McpServer,
  { type, httpKey = 'url' }: { type: boolean; httpKey?: string },
): Record<string, unknown> {
  if (server.transport === 'http') {
    return { ...(type && { type: 'http' }), [httpKey]: server.url }
  }
  return {
    ...(type && { type: 'stdio' }),
    command: server.command,
    ...(server.args.length > 0 && { args: server.args }),
  }
}

/** The servers of a JSON settings file, under `key`, by name; `null` without any. */
export function jsonServers(
  context: Pick<TargetContext, 'tools'>,
  key: string,
  options: { type: boolean; httpKey?: string },
): Record<string, Record<string, unknown>> | null {
  const servers = mcpServers(context.tools)
  if (servers.length === 0) return null
  return {
    [key]: Object.fromEntries(servers.map((server) => [server.name, jsonServer(server, options)])),
  }
}

/** Whether the tools become at least one MCP server (an API does not). */
export const hasServers = (context: Pick<TargetContext, 'tools'>) =>
  mcpServers(context.tools).length > 0

/** What every tool's "MCP servers" recommendation starts with. */
export function serversIntro(context: Pick<TargetContext, 'tools'>, file: string): string {
  const servers = mcpServers(context.tools)
  const run = servers.filter(
    (server) => server.transport === 'stdio' && server.command === MCP_RUN_COMMAND,
  )
  return `\`${file}\` declares ${servers.length === 1 ? 'the MCP server' : `the ${String(servers.length)} MCP servers`} of the Tools section of AGENTS.md (${servers.map((server) => `\`${server.name}\``).join(', ')}).${run.length > 0 ? ' The ones that need a token start through `coreloom-uml mcp run`, which fetches its values when the server starts: see "Tool values".' : ''}`
}
