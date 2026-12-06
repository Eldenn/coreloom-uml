import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import RefreshToolsJob from '#app/jobs/refresh-tools_job'
import { paginate } from '#app/shared/pagination/paginate'
import { serializeAdminTool } from '#app/tools/serializers/tool-serializer'
import { setToolBlocked } from '#app/tools/services/tools-catalog'
import { toolsQuery } from '#app/tools/services/tools-query'
import { acquireToolsRefresh, releaseToolsRefresh } from '#app/tools/services/tools-refresh-lock'
import { blockToolInput, listAdminToolsInput } from '#app/tools/validators/tools-input'
import type {
  AdminToolsListOutput,
  ToolRegistryReadOutput,
} from '#app/tools/validators/tools-output'

const TOOL_NOT_FOUND = { error: { message: 'Tool not found' } } as const

/**
 * What the admin does to the tool catalog (`middleware.admin()`): the commands `tools:block` and
 * `tools:refresh` as routes, and the whole catalog to review. These routes only write a row or
 * queue a job: none calls the registry.
 */
export default class AdminToolsController {
  async index({ request, response }: HttpContext) {
    const { page, perPage, search, state } = await request.validateUsing(listAdminToolsInput)
    const query = toolsQuery({ search, state })
      .preload('versions', (versions) => versions.orderBy('id', 'desc'))
      .orderBy('tools.registry_updated_at', 'desc')
      .orderBy('tools.id', 'desc')
    const list = await paginate(query, { page, perPage }, serializeAdminTool)
    const last = await db.from('tool_registry_reads').orderBy('started_at', 'desc').first()
    const lastRead: ToolRegistryReadOutput = last
      ? {
          startedAt: new Date(last.started_at).toISOString(),
          finishedAt: last.finished_at ? new Date(last.finished_at).toISOString() : null,
          complete: last.complete,
          error: last.error,
        }
      : null
    const output: AdminToolsListOutput & { lastRead: ToolRegistryReadOutput } = {
      ...list,
      lastRead,
    }
    return response.ok(output)
  }

  /** Keeps a tool from being attached, with why, or allows it again. Attached tools stay. */
  async update({ params, request, response }: HttpContext) {
    const { blocked, reason } = await request.validateUsing(blockToolInput)
    const found = await setToolBlocked({ id: Number(params.id) }, blocked, reason)
    if (!found) return response.notFound(TOOL_NOT_FOUND)
    return response.ok({ blocked })
  }

  /** Reads the registry now instead of at the next weekly run; one asked read at a time. */
  async refresh({ response }: HttpContext) {
    if (!(await acquireToolsRefresh())) {
      return response.conflict({ error: { message: 'A read of the registry is already running' } })
    }
    try {
      await RefreshToolsJob.dispatch({})
    } catch (error) {
      await releaseToolsRefresh()
      throw error
    }
    return response.accepted({ queued: true })
  }
}
