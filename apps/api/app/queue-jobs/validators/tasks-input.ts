import vine from '@vinejs/vine'
import { TASK_STATUSES, TASKS_LIMITS, WATCHED_QUEUES } from '#app/queue-jobs/constants/queue-jobs'

const toArray = (value: unknown) =>
  value === undefined || value === null || Array.isArray(value) ? value : [value]

/** `<queue>:<BullMQ id>`, as the list answers it. */
const taskId = () => vine.string().minLength(3).maxLength(TASKS_LIMITS.searchLength)

/**
 * `GET /admin/tasks`. `names` are the job classes whose name on screen matches the search: the web
 * translates them, the API only knows the classes.
 */
export const listTasksInput = vine.create(
  vine.object({
    page: vine.number().withoutDecimals().min(1).optional(),
    perPage: vine.number().withoutDecimals().min(1).optional(),
    search: vine.string().trim().maxLength(TASKS_LIMITS.searchLength).optional(),
    names: vine.array(vine.string().maxLength(100)).maxLength(100).parse(toArray).optional(),
    status: vine.enum(TASK_STATUSES).optional(),
    queue: vine.enum(WATCHED_QUEUES).optional(),
  }),
)

/** `POST /admin/tasks/stops` and `POST /admin/tasks/retries`. */
export const taskInput = vine.create(vine.object({ id: taskId() }))

/** `POST /admin/tasks/removals`. */
export const removeTasksInput = vine.create(
  vine.object({ ids: vine.array(taskId()).minLength(1).maxLength(TASKS_LIMITS.removals) }),
)
