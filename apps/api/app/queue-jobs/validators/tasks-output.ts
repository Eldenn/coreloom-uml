import type { TaskStatus } from '#app/queue-jobs/constants/queue-jobs'
import type { Paginated } from '#app/shared/pagination/paginate'

/** One job on the admin's Tasks page: never its data nor its error's message, which may hold an address or a secret. */
export type TaskOutput = {
  /** `<queue>:<BullMQ id>`, unique across queues. */
  id: string
  queue: string
  name: string
  status: TaskStatus
  /** A stop was asked for and the job has not reached its next safe point yet. */
  stopping: boolean
  queuedAt: string
  /** When a scheduled run starts. */
  runsAt: string | null
  startedAt: string | null
  finishedAt: string | null
  attempts: number
  maxAttempts: number
  /** The class of the error it last failed with. */
  errorType: string | null
  stoppable: boolean
  retryable: boolean
  removable: boolean
}

export type TasksOutput = Paginated<TaskOutput> & {
  /** Some queue holds more jobs than are read: older ones are found by their exact id only. */
  truncated: boolean
}

export type RemovedTasksOutput = {
  removed: number
  /** Jobs that could not be deleted: running, gone, or a schedule's next run. */
  refused: string[]
}
