import type { HttpContext } from '@adonisjs/core/http'
import { AGENT_TOOLS_NOT_FOUND, agentToolsEnabled } from '#app/agent-configs/services/tools-flag'
import { paginate } from '#app/shared/pagination/paginate'
import { ToolState, ToolVersionStatus } from '#app/tools/constants/tool'
import { serializeCatalogTool } from '#app/tools/serializers/tool-serializer'
import { toolsQuery } from '#app/tools/services/tools-query'
import { listToolsInput } from '#app/tools/validators/tools-input'
import type { ToolsListOutput } from '#app/tools/validators/tools-output'

/**
 * The tools an agent convention can attach from the catalog (behind `agent-tools`): servers of
 * the official MCP registry with a version the admin approved, read by the weekly
 * `RefreshToolsJob`. Read-only, shared by every account.
 */
export default class ToolsController {
  async index({ auth, request, response }: HttpContext) {
    if (!(await agentToolsEnabled(auth.getUserOrFail()))) {
      return response.notFound(AGENT_TOOLS_NOT_FOUND)
    }
    const { page, perPage, search } = await request.validateUsing(listToolsInput)
    const query = toolsQuery({ search, state: ToolState.Attachable })
      .preload('versions', (versions) =>
        versions
          .where('status', ToolVersionStatus.Approved)
          .whereNotNull('definition')
          .orderBy('id', 'desc'),
      )
      .orderByRaw('coalesce(tools.title, tools.registry_name) asc')
    const output: ToolsListOutput = await paginate(query, { page, perPage }, serializeCatalogTool)
    return response.ok(output)
  }
}
