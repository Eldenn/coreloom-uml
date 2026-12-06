// What the admin's tool catalog reads from its URL, and the tool and the last read of the
// registry the loaded page holds.
import {
  type AdminTool,
  type AdminToolsQuery,
  type ToolState,
  useAdminTools,
} from '@/lib/agent-tools'

export const TOOL_STATES = [
  'pending',
  'attachable',
  'unsupported',
  'rejected',
  'blocked',
] as const satisfies readonly ToolState[]

/** A server's display name: its title, else its registry name. */
export function toolTitle(tool: Pick<AdminTool, 'title' | 'registryName'>) {
  return tool.title ?? tool.registryName
}

export interface ToolsAdminSearch {
  q?: string
  state?: string
  page?: string
}

/** The query the URL describes, a state it does not know left out. */
export function adminToolsQuery(search: ToolsAdminSearch): AdminToolsQuery {
  return {
    search: search.q?.trim() === '' ? undefined : search.q?.trim(),
    state: TOOL_STATES.find((state) => state === search.state),
    page: Math.max(1, Number(search.page) || 1),
  }
}

/** The tool of the current page whose sheet is open, from the list already loaded. */
export function useAdminTool(search: ToolsAdminSearch, id: number | undefined) {
  const tools = useAdminTools(adminToolsQuery(search))
  return id === undefined ? undefined : tools.data?.data.find((tool) => tool.id === id)
}

export function useLastRead(search: ToolsAdminSearch) {
  return useAdminTools(adminToolsQuery(search)).data?.lastRead
}
