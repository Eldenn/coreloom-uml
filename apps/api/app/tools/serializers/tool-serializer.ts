import type { AgentTool } from '@coreloom-uml/catalog'
import { RegistryStatus, ToolState, ToolVersionStatus } from '#app/tools/constants/tool'
import type CatalogTool from '#app/tools/models/catalog-tool'
import type ToolVersion from '#app/tools/models/tool-version'
import type {
  AdminToolOutput,
  CatalogToolOutput,
  ToolVersionOutput,
} from '#app/tools/validators/tools-output'

function serializeBase(tool: CatalogTool) {
  return {
    id: tool.id,
    registryName: tool.registryName,
    title: tool.title,
    description: tool.description,
    websiteUrl: tool.websiteUrl,
    repositoryUrl: tool.repositoryUrl,
    registryStatus: tool.registryStatus,
    latestVersion: tool.latestVersion,
  }
}

export function serializeToolVersion(version: ToolVersion): ToolVersionOutput {
  return {
    id: version.id,
    version: version.version,
    tool: version.definition,
    problem: version.problem,
    status: version.status,
    reviewReason: version.reviewReason,
    reviewedAt: version.reviewedAt?.toISO() ?? null,
    createdAt: version.createdAt.toISO() ?? '',
  }
}

/** Expects `versions` preloaded, newest first. */
function versionsOf(tool: CatalogTool) {
  const versions = tool.$preloaded.versions ? tool.versions : []
  const latest = versions.find((version) => version.version === tool.latestVersion) ?? null
  const approved =
    versions.find(
      (version) => version.status === ToolVersionStatus.Approved && version.definition !== null,
    ) ?? null
  return { latest, approved }
}

/** A tool of `GET /tools`: expects its approved versions preloaded, newest first. */
export function serializeCatalogTool(tool: CatalogTool): CatalogToolOutput {
  const { approved } = versionsOf(tool)
  return {
    ...serializeBase(tool),
    version: approved?.version ?? '',
    tool: approved?.definition as AgentTool,
  }
}

export function toolState(tool: CatalogTool): ToolState {
  const { latest, approved } = versionsOf(tool)
  if (tool.blocked) return ToolState.Blocked
  if (approved && tool.registryStatus === RegistryStatus.Active) return ToolState.Attachable
  if (!latest || latest.definition === null) return ToolState.Unsupported
  if (latest.status === ToolVersionStatus.Rejected) return ToolState.Rejected
  return ToolState.Pending
}

/** A tool of `GET /admin/tools`: expects `versions` preloaded, newest first. */
export function serializeAdminTool(tool: CatalogTool): AdminToolOutput {
  const { latest, approved } = versionsOf(tool)
  return {
    ...serializeBase(tool),
    state: toolState(tool),
    blocked: tool.blocked,
    blockedReason: tool.blockedReason,
    latest: latest ? serializeToolVersion(latest) : null,
    approved: approved ? serializeToolVersion(approved) : null,
    registryUpdatedAt: tool.registryUpdatedAt.toISO() ?? '',
  }
}
