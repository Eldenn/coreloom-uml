import { likePattern } from '#app/shared/database/like-pattern'
import { RegistryStatus, ToolState, ToolVersionStatus } from '#app/tools/constants/tool'
import CatalogTool from '#app/tools/models/catalog-tool'
import { ATTACHABLE_SQL } from '#app/tools/services/tools-catalog'

const LATEST = `select 1 from tool_versions latest where latest.tool_id = tools.id
  and latest.version = tools.latest_version`

/**
 * The `where` of each state. Unlike `toolState`, `pending` also holds attachable tools whose
 * latest version waits for a review: the admin's queue.
 */
const STATE_SQL: Readonly<Record<ToolState, string>> = {
  [ToolState.Attachable]: ATTACHABLE_SQL,
  [ToolState.Blocked]: 'tools.blocked = true',
  [ToolState.Pending]: `tools.blocked = false and tools.registry_status = '${RegistryStatus.Active}'
    and exists (${LATEST} and latest.status = '${ToolVersionStatus.Pending}'
      and latest.definition is not null)`,
  [ToolState.Unsupported]: `tools.blocked = false and not (${ATTACHABLE_SQL})
    and not exists (${LATEST} and latest.definition is not null)`,
  [ToolState.Rejected]: `tools.blocked = false and not (${ATTACHABLE_SQL})
    and exists (${LATEST} and latest.status = '${ToolVersionStatus.Rejected}')`,
}

/** Catalog tools found by `search` in their name, title or description, in `state`. */
export function toolsQuery({ search, state }: { search?: string; state?: ToolState }) {
  const query = CatalogTool.query()
  if (search) {
    const pattern = likePattern(search)
    query.whereRaw(
      '(tools.registry_name ilike ? or tools.title ilike ? or tools.description ilike ?)',
      [pattern, pattern, pattern],
    )
  }
  if (state) query.whereRaw(STATE_SQL[state])
  return query
}
