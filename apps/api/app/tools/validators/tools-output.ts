import type { AgentTool } from '@coreloom-uml/catalog'
import type { Paginated } from '#app/shared/pagination/paginate'
import type { RegistryStatus, ToolState, ToolVersionStatus } from '#app/tools/constants/tool'

/** A server of the official MCP registry, as the catalog keeps it. */
type ToolBaseOutput = {
  id: number
  registryName: string
  title: string | null
  description: string | null
  websiteUrl: string | null
  repositoryUrl: string | null
  registryStatus: RegistryStatus
  latestVersion: string
}

/**
 * `GET /tools`: a tool an agent convention can attach, as its newest approved version makes it
 * (`POST /agent-configs/:id/tools` with `{ catalogTool: id }`).
 */
export type CatalogToolOutput = ToolBaseOutput & {
  version: string
  tool: AgentTool
}

export type ToolsListOutput = Paginated<CatalogToolOutput>

/** One version of a tool and its review; `tool` is null when it became none (`problem`). */
export type ToolVersionOutput = {
  id: number
  version: string
  tool: AgentTool | null
  problem: string | null
  status: ToolVersionStatus
  reviewReason: string | null
  reviewedAt: string | null
  createdAt: string
}

/** `GET /admin/tools`: where a tool stands, its latest version and the newest approved one. */
export type AdminToolOutput = ToolBaseOutput & {
  state: ToolState
  blocked: boolean
  blockedReason: string | null
  latest: ToolVersionOutput | null
  approved: ToolVersionOutput | null
  registryUpdatedAt: string
}

export type AdminToolsListOutput = Paginated<AdminToolOutput>

/** The last read of the registry, complete or not. */
export type ToolRegistryReadOutput = {
  startedAt: string
  finishedAt: string | null
  complete: boolean
  error: string | null
} | null
