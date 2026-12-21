// What the Tasks page reads from its URL (pure, so it is tested without a browser).
import type { Task, TasksQuery, TaskStatus } from '@/lib/tasks'

export const TASK_STATUSES = [
  'running',
  'queued',
  'scheduled',
  'failed',
  'stopped',
  'done',
] as const satisfies readonly TaskStatus[]

/** The queues of the API's `WATCHED_QUEUES`. */
export const TASK_QUEUES = [
  'default',
  'code-maps',
  'webhooks',
  'skill-scans',
  'skill-topics',
  'convention-evals',
] as const satisfies readonly NonNullable<TasksQuery['queue']>[]

export const TASKS_PAGE_SIZES = [20, 50, 100]

export interface TasksSearch {
  q?: string
  status?: string
  queue?: string
  page?: string
  size?: string
}

/**
 * The query the URL describes, a value it does not know left out. The API knows the job classes,
 * not their names on screen: the classes whose name matches the search are sent with it.
 */
export function tasksQuery(search: TasksSearch, names: Record<string, string>) {
  const text = search.q?.trim() ?? ''
  const matching = Object.keys(names).filter((name) =>
    names[name].toLocaleLowerCase().includes(text.toLocaleLowerCase()),
  )
  return {
    ...(text && { search: text, ...(matching.length > 0 && { names: matching }) }),
    status: TASK_STATUSES.find((status) => status === search.status),
    queue: TASK_QUEUES.find((queue) => queue === search.queue),
    page: Math.max(1, Math.floor(Number(search.page)) || 1),
    perPage: TASKS_PAGE_SIZES.find((size) => String(size) === search.size) ?? TASKS_PAGE_SIZES[0],
  } satisfies TasksQuery
}

/** How long a task ran, or has been running; null when it is not known. */
export function taskDuration(task: Task, now: number): number | null {
  if (!task.startedAt) return null
  const start = Date.parse(task.startedAt)
  if (task.status === 'running') return Math.max(0, now - start)
  return task.finishedAt ? Math.max(0, Date.parse(task.finishedAt) - start) : null
}
