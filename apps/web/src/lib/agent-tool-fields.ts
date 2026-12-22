// The rules of an agent tool's fields, as the catalog's `agentToolSchema` checks them, and what
// the screen derives from a tool: the line that starts it, the variables still missing a value,
// the generated files that declare it. Pure, so the form says them before the API does.
import type { AgentConfig, AgentGeneration } from '@/lib/agent-configs'

export type AgentToolItem = AgentConfig['tools'][number]
/** A tool as a generation froze it (no id, no values). */
export type FrozenTool = AgentGeneration['tools'][number]
export type ToolKind = FrozenTool['kind']
export interface ToolHeader {
  name: string
  env: string
  prefix: string
}
export type ToolEnv = FrozenTool['env'][number]
export type PackageRegistry = 'npm' | 'pypi' | 'oci'

/** The kinds the owner types: a command line tool is only ever a built-in one. */
export const TOOL_KINDS = ['mcp-stdio', 'mcp-http', 'api'] as const satisfies readonly ToolKind[]
export type CustomToolKind = (typeof TOOL_KINDS)[number]
export const PACKAGE_REGISTRIES = ['npm', 'pypi', 'oci'] as const satisfies PackageRegistry[]

/** Limits the API checks, repeated so the form says them before the server does. */
export const TOOL_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const TOOL_SLUG_MAX_LENGTH = 64
export const TOOL_NAME_MAX_LENGTH = 100
export const TOOL_INSTRUCTIONS_MAX_LENGTH = 300
/** Longest `env`, `headers` and `args`. */
export const TOOL_LIST_MAX = 20
/** Tools one convention holds. */
export const TOOLS_MAX = 30
/** A POSIX environment variable name. */
export const TOOL_ENV_NAME = /^[A-Z_][A-Z0-9_]*$/
/** Longest value a variable takes (`AGENT_TOOL_VALUE_MAX_LENGTH`). */
export const TOOL_VALUE_MAX_LENGTH = 4096
/** A command typed for a custom server: one word or path. */
export const TOOL_COMMAND = /^[\w@./+-]+$/
/** The tools attached by their slug (`{ builtin }`), as the catalog's `BUILTIN_TOOLS`. */
const BUILTIN_TOOLS = [
  { slug: 'coreloom-uml', kind: 'mcp-http', name: 'Coreloom UML' },
  { slug: 'github-cli', kind: 'cli', name: 'GitHub CLI' },
] as const satisfies readonly Pick<FrozenTool, 'slug' | 'kind' | 'name'>[]
export type BuiltinTool = (typeof BUILTIN_TOOLS)[number]

/** Whether it is the GitHub CLI: a tool the owner typed may hold its slug, never its kind. */
export const isGithubCli = (tool: Pick<FrozenTool, 'kind' | 'slug'>) =>
  tool.kind === 'cli' && tool.slug === 'github-cli'

/** The built-in tools to offer for a search; the GitHub CLI needs the `agent-github` flag. */
export function builtinTools(search: string, agentGithub: boolean): BuiltinTool[] {
  const wanted = search.toLowerCase()
  return BUILTIN_TOOLS.filter(
    (tool) =>
      (agentGithub || !isGithubCli(tool)) &&
      (tool.name.toLowerCase().includes(wanted) || tool.slug.includes(wanted)),
  )
}

/** One header per line, as AGENTS.md writes them: `Authorization: Bearer $GITHUB_TOKEN`. */
const HEADER_LINE = /^([A-Za-z0-9!#$%&'*+.^_|~-]+)\s*:\s*([A-Za-z0-9 ._-]*?)\$([A-Z_][A-Z0-9_]*)$/

/** Non-blank lines, trimmed. */
export function lines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

/** The headers of a text, one per line, and the lines that are not one. */
export function parseHeaders(text: string): { headers: ToolHeader[]; invalid: string[] } {
  const headers: ToolHeader[] = []
  const invalid: string[] = []
  for (const line of lines(text)) {
    const match = HEADER_LINE.exec(line)
    if (match?.[1] && match[3]) headers.push({ name: match[1], prefix: match[2], env: match[3] })
    else invalid.push(line)
  }
  return { headers, invalid }
}

export function formatHeaders(headers: readonly ToolHeader[]): string {
  return headers.map((header) => `${header.name}: ${header.prefix}$${header.env}`).join('\n')
}

/**
 * The variables a tool lists: the names typed, then those its headers read, each once. A name
 * kept from `before` keeps its description and whether it is required; a new one is required.
 */
export function mergeEnv(
  names: readonly string[],
  headers: readonly ToolHeader[],
  before: readonly ToolEnv[] = [],
): ToolEnv[] {
  const all = [...new Set([...names, ...headers.map((header) => header.env)])]
  return all.map(
    (name) =>
      before.find((variable) => variable.name === name) ?? {
        name,
        description: null,
        required: true,
      },
  )
}

/** Whether the coding tools start or connect to it as an MCP server. */
export const isMcpTool = (tool: Pick<FrozenTool, 'kind'>) =>
  tool.kind === 'mcp-stdio' || tool.kind === 'mcp-http'

/**
 * What starts a server or where a tool is, as one line; `null` for the built-in server and a
 * command line tool.
 */
export function toolLocation(tool: FrozenTool): string | null {
  if (tool.kind === 'cli') return null
  if (tool.kind !== 'mcp-stdio') return tool.url
  const args = tool.args.join(' ')
  if (!tool.package) return [tool.command ?? '', args].filter(Boolean).join(' ')
  const { registryType, identifier, version } = tool.package
  const start = {
    npm: `npx -y ${identifier}@${version}`,
    pypi: `uvx ${identifier}==${version}`,
    oci: `docker run -i --rm ${identifier}:${version}`,
  }[registryType]
  return [start, args].filter(Boolean).join(' ')
}

/** The required variables without a saved value: the server will not start without them. */
export function missingValues(tool: AgentToolItem): string[] {
  const saved = new Set(tool.values.map((value) => value.name))
  return tool.env
    .filter((variable) => variable.required && !saved.has(variable.name))
    .map((v) => v.name)
}

/** Whether a JSON settings object declares a server under `slug`. */
function declaresServer(content: string, slug: string): boolean {
  try {
    const parsed: unknown = JSON.parse(content)
    if (!parsed || typeof parsed !== 'object') return false
    return ['mcpServers', 'servers'].some((key) => {
      const servers = (parsed as Record<string, unknown>)[key]
      return !!servers && typeof servers === 'object' && slug in servers
    })
  } catch {
    return false
  }
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The files of a generation that declare or describe a tool: the MCP settings (JSON entries,
 * Codex's `mcp_servers.<slug>` keys) and the instructions that list it in their Tools section.
 */
export function toolFiles(
  tool: FrozenTool,
  files: readonly { path: string; content: string }[],
): string[] {
  const codex = new RegExp(`^\\[?mcp_servers\\.${escapeRegExp(tool.slug)}[\\]\\s=]`, 'm')
  const listed = {
    'mcp-stdio': `(MCP server \`${tool.slug}\`)`,
    'mcp-http': `(MCP server \`${tool.slug}\`)`,
    api: `(HTTP API at <${toolLocation(tool) ?? ''}>`,
    cli: `**${tool.name}** (command \``,
  }[tool.kind]
  return files
    .filter((file) => {
      if (file.path.endsWith('.json'))
        return isMcpTool(tool) && declaresServer(file.content, tool.slug)
      if (file.path.endsWith('.toml')) return isMcpTool(tool) && codex.test(file.content)
      return file.content.includes(listed)
    })
    .map((file) => file.path)
}

/** A slug from a name: lower case words joined by hyphens, within the limit. */
export function toolSlug(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, TOOL_SLUG_MAX_LENGTH)
    .replace(/-+$/, '')
}
