// Query and mutation hooks for the tools of an agent configuration and for the tool catalog
// (behind the `agent-tools` flag): attaching a built-in, catalog or custom tool, the values of
// its variables (written, never read back: the API answers a hint), and the admin's review of
// the catalog the weekly read of the official MCP registry fills.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { agentConfigKeys } from '@/lib/agent-configs'
import type { CustomToolKind, PackageRegistry, ToolHeader } from '@/lib/agent-tool-fields'
import { client, getErrorMessage } from '@/lib/client'

export type CatalogTool = Awaited<ReturnType<typeof client.api.tools.index>>['data'][number]
export type AdminToolsPage = Awaited<ReturnType<typeof client.api.admin.tools.index>>
export type AdminTool = AdminToolsPage['data'][number]
export type ToolState = AdminTool['state']
export type ToolVersion = NonNullable<AdminTool['latest']>

export const toolKeys = {
  all: ['tools'] as const,
  catalog: (search: string) => ['tools', 'catalog', search] as const,
  admin: ['tools', 'admin'] as const,
  adminList: (query: AdminToolsQuery) => ['tools', 'admin', query] as const,
}

/** The API's message, followed by the reasons a tool was refused (422) when it lists them. */
export function toolErrorMessage(error: unknown, fallback: string): string {
  const message = getErrorMessage(error, fallback)
  const body =
    error && typeof error === 'object' && 'response' in error
      ? (error.response as { error?: { problems?: unknown } } | undefined)
      : undefined
  const problems = body?.error?.problems
  return Array.isArray(problems) && problems.length > 0
    ? `${message}: ${problems.filter((p) => typeof p === 'string').join(' ; ')}`
    : message
}

/** The status of a failed call, to tell a taken slug (409) from the rest. */
export function errorStatus(error: unknown): number | undefined {
  return error && typeof error === 'object' && 'status' in error && typeof error.status === 'number'
    ? error.status
    : undefined
}

/** What the catalog offers to attach, found by name or description, first page only. */
export function useCatalogTools(search: string, enabled: boolean) {
  return useQuery({
    queryKey: toolKeys.catalog(search),
    queryFn: async () =>
      client.api.tools.index({
        query: { search: search === '' ? undefined : search, perPage: 20 },
      }),
    enabled,
    placeholderData: keepPreviousData,
  })
}

/** A tool the owner types, as the API takes it under `tool`. */
export interface CustomToolFields {
  kind: CustomToolKind
  slug: string
  name: string
  instructions: string | null
  env: { name: string; description: string | null; required: boolean }[]
  headers?: ToolHeader[]
  package?: { registryType: PackageRegistry; identifier: string; version: string } | null
  command?: string | null
  args?: string[]
  url?: string | null
  openapiUrl?: string | null
}

export type NewTool =
  { builtin: string } | { catalogTool: number; slug?: string } | { tool: CustomToolFields }

/** Writes answer with the tool and the impact: the configuration is read again. */
function useRefreshConfig(configId: number) {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: agentConfigKeys.detail(configId) })
}

/** Without a prefix, a header leaves `prefix` out: the API reads an empty string as missing. */
function withoutEmptyPrefixes<T extends { headers?: ToolHeader[] }>(tool: T): T {
  if (!tool.headers) return tool
  return {
    ...tool,
    headers: tool.headers.map(({ prefix, ...header }) =>
      prefix === '' ? header : { ...header, prefix },
    ) as ToolHeader[],
  }
}

/** 409 on a taken slug, 422 with the reasons on a tool the catalog refuses. */
export function useCreateTool(configId: number) {
  const refresh = useRefreshConfig(configId)
  return useMutation({
    mutationFn: (body: NewTool) =>
      client.api.agentConfigs.tools.store({
        params: { id: configId },
        body: 'tool' in body ? { tool: withoutEmptyPrefixes(body.tool) } : body,
      }),
    onSuccess: refresh,
  })
}

/** Omitted fields keep their value; a built-in or catalog tool only takes `instructions`. */
export function useUpdateTool(configId: number) {
  const refresh = useRefreshConfig(configId)
  return useMutation({
    mutationFn: ({ toolId, tool }: { toolId: number; tool: Partial<CustomToolFields> }) => {
      const { kind: _kind, ...fields } = withoutEmptyPrefixes(tool)
      return client.api.agentConfigs.tools.update({
        params: { id: configId, toolId },
        body: { tool: fields },
      })
    },
    onSuccess: refresh,
  })
}

export function useDeleteTool(configId: number) {
  const refresh = useRefreshConfig(configId)
  return useMutation({
    mutationFn: (toolId: number) =>
      client.api.agentConfigs.tools.destroy({ params: { id: configId, toolId } }),
    onSuccess: refresh,
  })
}

/** Saves one variable's value; the answer holds its last characters only. */
export function useSaveToolValue(configId: number) {
  const refresh = useRefreshConfig(configId)
  return useMutation({
    mutationFn: ({ toolId, name, value }: { toolId: number; name: string; value: string }) =>
      client.api.agentConfigs.tools.values.save({
        params: { id: configId, toolId, name },
        body: { value },
      }),
    onSuccess: refresh,
  })
}

export function useDeleteToolValue(configId: number) {
  const refresh = useRefreshConfig(configId)
  return useMutation({
    mutationFn: ({ toolId, name }: { toolId: number; name: string }) =>
      client.api.agentConfigs.tools.values.destroy({ params: { id: configId, toolId, name } }),
    onSuccess: refresh,
  })
}

export interface AdminToolsQuery {
  state?: ToolState
  search?: string
  page: number
}

export const ADMIN_TOOLS_PAGE_SIZE = 20

/** Every catalog tool where it stands, for the admin, with the registry's last read. */
export function useAdminTools(query: AdminToolsQuery) {
  return useQuery({
    queryKey: toolKeys.adminList(query),
    queryFn: () =>
      client.api.admin.tools.index({
        query: {
          state: query.state,
          search: query.search,
          page: query.page,
          perPage: ADMIN_TOOLS_PAGE_SIZE,
        },
      }),
    placeholderData: keepPreviousData,
  })
}

function useRefreshTools() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: toolKeys.all })
}

/** Approves or rejects one version; 409 for a version that became no tool. */
export function useReviewToolVersion() {
  const refresh = useRefreshTools()
  return useMutation({
    mutationFn: ({
      versionId,
      status,
      reason,
    }: {
      versionId: number
      status: 'approved' | 'rejected'
      reason?: string
    }) =>
      client.api.admin.toolVersions.update({
        params: { id: versionId },
        body: { status, reason: reason ?? null },
      }),
    onSuccess: refresh,
  })
}

/** Keeps a tool from being attached, with why, or allows it again. */
export function useBlockTool() {
  const refresh = useRefreshTools()
  return useMutation({
    mutationFn: ({
      toolId,
      blocked,
      reason,
    }: {
      toolId: number
      blocked: boolean
      reason?: string
    }) =>
      client.api.admin.tools.update({
        params: { id: toolId },
        body: { blocked, reason: reason ?? null },
      }),
    onSuccess: refresh,
  })
}

/** Queues a read of the registry now; 409 while one runs. */
export function useReadRegistry() {
  return useMutation({ mutationFn: () => client.api.admin.tools.refresh({}) })
}
