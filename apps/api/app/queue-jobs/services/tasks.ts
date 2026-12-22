import redis from '@adonisjs/redis/services/main'
import queue from '@nemoventures/adonis-jobs/services/main'
import type { Job as BullJob } from 'bullmq'
import {
  JOB_STOP,
  TASKS_LIMITS,
  TaskStatus,
  WATCHED_QUEUES,
} from '#app/queue-jobs/constants/queue-jobs'
import { controlOf } from '#app/queue-jobs/services/job-controls'
import { clearStop, requestStop, stopKey } from '#app/queue-jobs/services/job-stop'
import type {
  RemovedTasksOutput,
  TaskOutput,
  TasksOutput,
} from '#app/queue-jobs/validators/tasks-output'
import {
  PAGINATION_DEFAULT_PER_PAGE,
  PAGINATION_MAX_PER_PAGE,
  type PaginationParams,
} from '#app/shared/pagination/paginate'

type QueueName = (typeof WATCHED_QUEUES)[number]

const PENDING_STATES = ['waiting', 'delayed', 'prioritized'] as const
const STATES = ['active', ...PENDING_STATES, 'completed', 'failed'] as const
type State = (typeof STATES)[number]

const isPending = (state: string) => (PENDING_STATES as readonly string[]).includes(state)

function statusOf(job: BullJob, state: State, now: number): TaskStatus {
  if (state === 'active') return TaskStatus.Running
  if (state === 'completed') return TaskStatus.Done
  if (state === 'failed') {
    return job.failedReason === JOB_STOP.failedReason ? TaskStatus.Stopped : TaskStatus.Failed
  }
  const due = job.timestamp + job.delay <= now
  return job.repeatJobKey && !due && job.attemptsMade === 0
    ? TaskStatus.Scheduled
    : TaskStatus.Queued
}

/** The class an error's stack starts with; its message is never read out. */
export function errorTypeOf(stacktrace: readonly string[] | null | undefined): string | null {
  return (
    /^[A-Za-z_$][\w$]{0,79}(?:Error|Exception)(?=:|\s|$)/.exec(stacktrace?.at(-1) ?? '')?.[0] ??
    null
  )
}

const iso = (time: number | undefined) => (time ? new Date(time).toISOString() : null)

function serialize(name: QueueName, job: BullJob, state: State, now: number): TaskOutput {
  const status = statusOf(job, state, now)
  const control = controlOf(job.name)
  return {
    id: `${name}:${job.id ?? ''}`,
    queue: name,
    name: job.name,
    status,
    stopping: false,
    queuedAt: new Date(job.timestamp).toISOString(),
    runsAt: status === TaskStatus.Scheduled ? iso(job.timestamp + job.delay) : null,
    startedAt: iso(job.processedOn),
    finishedAt: iso(job.finishedOn),
    attempts: job.attemptsMade,
    maxAttempts: job.opts.attempts ?? 1,
    errorType: status === TaskStatus.Stopped ? null : errorTypeOf(job.stacktrace),
    stoppable: status === TaskStatus.Running && control.stoppable === true,
    retryable: state === 'failed' && control.retryable === true,
    removable: status !== TaskStatus.Running && status !== TaskStatus.Scheduled,
  }
}

/** A task's queue and BullMQ id, or null when it names no queue of ours. */
async function findJob(id: string): Promise<{ queueName: QueueName; job: BullJob } | null> {
  const colon = id.indexOf(':')
  const queueName = WATCHED_QUEUES.find((name) => name === id.slice(0, colon))
  const jobId = id.slice(colon + 1)
  if (!queueName || !jobId) return null
  const job = await queue.useQueue(queueName).getJob(jobId)
  return job ? { queueName, job } : null
}

async function readQueue(name: QueueName, now: number) {
  const bull = queue.useQueue(name)
  const read = await Promise.all(
    STATES.map(async (state) => {
      const jobs = await bull.getJobs([state], 0, TASKS_LIMITS.perQueueState - 1)
      // A job removed between its id and its fields being read comes back empty.
      return jobs.filter((job) => job?.id).map((job) => serialize(name, job, state, now))
    }),
  )
  const counts = await bull.getJobCounts(...STATES)
  return {
    tasks: read.flat(),
    truncated: Object.values(counts).some((count) => count > TASKS_LIMITS.perQueueState),
  }
}

/** The job a search names by its exact id, however old, with or without its queue. */
async function exactMatches(search: string, now: number): Promise<TaskOutput[]> {
  const ids = [search, ...WATCHED_QUEUES.map((name) => `${name}:${search}`)]
  const found = await Promise.all(ids.map(findJob))
  const tasks = await Promise.all(
    found.map(async (item) => {
      if (!item) return []
      const current = await item.job.getState()
      const state = STATES.find((known) => known === current)
      return state ? [serialize(item.queueName, item.job, state, now)] : []
    }),
  )
  return tasks.flat()
}

/** Running first, then waiting, then the latest to end, then what is only scheduled. */
const RANK: Record<TaskStatus, number> = {
  running: 0,
  queued: 1,
  done: 2,
  failed: 2,
  stopped: 2,
  scheduled: 3,
}

function compare(a: TaskOutput, b: TaskOutput): number {
  const byRank = RANK[a.status] - RANK[b.status]
  if (byRank !== 0) return byRank
  if (a.status === TaskStatus.Scheduled) return (a.runsAt ?? '').localeCompare(b.runsAt ?? '')
  const at = (task: TaskOutput) => task.finishedAt ?? task.startedAt ?? task.queuedAt
  return at(b).localeCompare(at(a))
}

export type TasksQuery = PaginationParams & {
  search?: string
  names?: string[]
  status?: TaskStatus
  queue?: QueueName
}

/**
 * Every job of the queues, whatever its state, a page at a time.
 */
// ponytail: reads up to `perQueueState` jobs per queue and state on each call, then filters in
// memory; keep an index of our own if the page ever gets slow.
export async function listTasks(query: TasksQuery, now = Date.now()): Promise<TasksOutput> {
  const names = query.queue ? [query.queue] : WATCHED_QUEUES
  const queues = await Promise.all(names.map((name) => readQueue(name, now)))
  const byId = new Map(queues.flatMap((read) => read.tasks).map((task) => [task.id, task]))
  const search = query.search?.toLowerCase()
  if (query.search) {
    for (const task of await exactMatches(query.search, now)) {
      if (!query.queue || task.queue === query.queue) byId.set(task.id, task)
    }
  }
  const matched = [...byId.values()]
    .filter((task) => !query.status || task.status === query.status)
    .filter(
      (task) =>
        !search ||
        task.id.toLowerCase().includes(search) ||
        task.name.toLowerCase().includes(search) ||
        query.names?.includes(task.name),
    )
    .sort(compare)

  const perPage = Math.min(query.perPage ?? PAGINATION_DEFAULT_PER_PAGE, PAGINATION_MAX_PER_PAGE)
  const lastPage = Math.max(1, Math.ceil(matched.length / perPage))
  // A page emptied by a deletion shows the one before it.
  const page = Math.min(query.page ?? 1, lastPage)
  const data = await Promise.all(
    matched.slice((page - 1) * perPage, page * perPage).map(async (task) => ({
      ...task,
      stopping:
        task.stoppable &&
        (await redis.exists(stopKey(task.queue, task.id.slice(task.queue.length + 1)))) > 0,
    })),
  )
  return {
    data,
    meta: { page, perPage, total: matched.length, lastPage },
    truncated: queues.some((read) => read.truncated),
  }
}

export type TaskOutcome = 'ok' | 'not_found' | 'refused'

/** Asks a running job to stop at its next safe point (`stoppable`). */
export async function stopTask(id: string): Promise<TaskOutcome> {
  const found = await findJob(id)
  if (!found) return 'not_found'
  const { queueName, job } = found
  if (!controlOf(job.name).stoppable || (await job.getState()) !== 'active') return 'refused'
  await requestStop(queueName, String(job.id))
  return 'ok'
}

/** Queues a failed or stopped job again, with all its attempts. */
export async function retryTask(id: string): Promise<TaskOutcome> {
  const found = await findJob(id)
  if (!found) return 'not_found'
  const { queueName, job } = found
  const { retryable, slot } = controlOf(job.name)
  if (!retryable || (await job.getState()) !== 'failed') return 'refused'
  if (slot && !(await slot.acquire())) return 'refused'
  try {
    await clearStop(queueName, String(job.id))
    await job.retry('failed', { resetAttemptsMade: true })
  } catch (error) {
    await slot?.release()
    // Retried or deleted by someone else meanwhile.
    if ((await job.getState()) !== 'failed') return 'refused'
    throw error
  }
  return 'ok'
}

/** Deletes jobs that do not run, and settles what those still waiting leave behind. */
export async function removeTasks(ids: readonly string[]): Promise<RemovedTasksOutput> {
  const result: RemovedTasksOutput = { removed: 0, refused: [] }
  for (const id of new Set(ids)) {
    if (await removeTask(id)) result.removed += 1
    else result.refused.push(id)
  }
  return result
}

async function removeTask(id: string): Promise<boolean> {
  const found = await findJob(id)
  if (!found) return false
  const { queueName, job } = found
  const pending = isPending(await job.getState())
  if (pending && statusOf(job, 'delayed', Date.now()) === TaskStatus.Scheduled) return false
  try {
    // Throws while a worker runs it, or when it is its schedule's next run.
    await job.remove()
  } catch {
    return false
  }
  if (pending) {
    const { slot, abandon } = controlOf(job.name)
    await clearStop(queueName, String(job.id))
    await slot?.release()
    await abandon?.(job.data as never)
  }
  return true
}
