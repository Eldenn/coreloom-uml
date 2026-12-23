import type { HttpContext } from '@adonisjs/core/http'
import { listTasks, removeTasks, retryTask, stopTask } from '#app/queue-jobs/services/tasks'
import { listTasksInput, removeTasksInput, taskInput } from '#app/queue-jobs/validators/tasks-input'

const NOT_FOUND = { error: { message: 'This task no longer exists' } }

/** The admin's Tasks page (`middleware.admin()`). A log line names the job, never its data. */
export default class AdminTasksController {
  /** `GET /admin/tasks` */
  async index({ request, response }: HttpContext) {
    return response.ok(await listTasks(await request.validateUsing(listTasksInput)))
  }

  /** `POST /admin/tasks/stops`: the job ends at its next safe point, so this only says it was asked. */
  async stop({ request, response, logger }: HttpContext) {
    const { id } = await request.validateUsing(taskInput)
    const outcome = await stopTask(id)
    if (outcome === 'not_found') return response.notFound(NOT_FOUND)
    if (outcome === 'refused') {
      return response.conflict({
        error: { message: 'This task is not one that can be stopped now' },
      })
    }
    logger.info({ task: id }, 'task stop asked by the admin')
    return response.noContent()
  }

  /** `POST /admin/tasks/retries` */
  async retry({ request, response, logger }: HttpContext) {
    const { id } = await request.validateUsing(taskInput)
    const outcome = await retryTask(id)
    if (outcome === 'not_found') return response.notFound(NOT_FOUND)
    if (outcome === 'refused') {
      return response.conflict({ error: { message: 'This task cannot be retried now' } })
    }
    logger.info({ task: id }, 'task retried by the admin')
    return response.noContent()
  }

  /** `POST /admin/tasks/removals` */
  async remove({ request, response, logger }: HttpContext) {
    const { ids } = await request.validateUsing(removeTasksInput)
    const result = await removeTasks(ids)
    logger.info(
      { removed: result.removed, refused: result.refused.length },
      'tasks deleted by the admin',
    )
    return response.ok(result)
  }
}
