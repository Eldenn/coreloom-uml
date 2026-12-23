import { type AgentTool, ToolKind } from '../tools.ts'
import { Right, RightStatus, type Role } from './role.ts'

/**
 * Whether the agent reaches the tool over the network: a remote MCP server (the built-in one
 * included) or an HTTP API. A local server (`mcp-stdio`) and a command line tool run on the
 * machine: what they reach is up to the role's rights over commands and the network.
 */
export const isRemoteTool = (tool: AgentTool) =>
  tool.kind === ToolKind.McpHttp || tool.kind === ToolKind.Api

/**
 * The configuration's tools the role may use, in the configuration's order: those it lists (all
 * of them when it lists none, `tools: null`), less the remote ones when it lacks `network`.
 */
export function roleTools(role: Role, tools: readonly AgentTool[]): AgentTool[] {
  const network = role.rights.includes(Right.Network)
  return tools.filter(
    (tool) =>
      (role.tools === null || role.tools.includes(tool.slug)) && (network || !isRemoteTool(tool)),
  )
}

/** The configuration's tools the role may not use, in the configuration's order. */
export function deniedTools(role: Role, tools: readonly AgentTool[]): AgentTool[] {
  const granted = roleTools(role, tools)
  return tools.filter((tool) => !granted.includes(tool))
}

/** What a tool does with one of the configuration's tools when it runs the role. */
export type RoleToolStatus = { slug: string; status: RightStatus }

/**
 * What becomes of each of the configuration's tools when a tool runs the role, in the
 * configuration's order: `enforced` are the slugs of the denied tools that tool refuses by itself.
 */
export function roleToolMatrix(
  role: Role,
  tools: readonly AgentTool[],
  enforced: readonly string[],
): RoleToolStatus[] {
  const granted = roleTools(role, tools)
  return tools.map((tool) => ({
    slug: tool.slug,
    status: granted.includes(tool)
      ? RightStatus.Granted
      : enforced.includes(tool.slug)
        ? RightStatus.Enforced
        : RightStatus.Instruction,
  }))
}
