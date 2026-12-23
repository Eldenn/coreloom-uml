import { AI_QUEUE } from '#app/ai-runs/constants/ai-runs'
import { CODE_MAPS_QUEUE } from '#app/code-maps/constants/code-map'
import { CONVENTION_EVALS_QUEUE } from '#app/convention-evals/constants/queue'
import { SKILL_SCANS_QUEUE } from '#app/skills/constants/skill-scan'
import { SKILL_TOPICS_QUEUE } from '#app/skills/constants/skill-topics'
import { WEBHOOKS_QUEUE } from '#app/webhooks/constants/webhooks'

/** Every queue of `config/queue.ts`: the admin's view of the jobs reads them all. */
export const WATCHED_QUEUES = [
  'default',
  CODE_MAPS_QUEUE,
  SKILL_SCANS_QUEUE,
  SKILL_TOPICS_QUEUE,
  CONVENTION_EVALS_QUEUE,
  WEBHOOKS_QUEUE,
  AI_QUEUE,
] as const

/** What the admin's view says of a job (BullMQ's waiting, delayed and prioritized are all `queued`). */
export const QueueJobStatus = {
  Queued: 'queued',
  Running: 'running',
  Done: 'done',
  Failed: 'failed',
} as const
export type QueueJobStatus = (typeof QueueJobStatus)[keyof typeof QueueJobStatus]

/** Where a job stands on the admin's Tasks page, which also tells apart what the header does not. */
export const TaskStatus = {
  ...QueueJobStatus,
  /** A run of a schedule that is not due yet. */
  Scheduled: 'scheduled',
  /** Ended by the admin while it ran. */
  Stopped: 'stopped',
} as const
export type TaskStatus = (typeof TaskStatus)[keyof typeof TaskStatus]
export const TASK_STATUSES = Object.values(TaskStatus)

export const TASKS_LIMITS = {
  /** The newest jobs read per queue and state: past it, only an exact id finds an older one. */
  perQueueState: 500,
  /** Jobs one request deletes: a page of the list. */
  removals: 100,
  searchLength: 200,
} as const

export const JOB_STOP = {
  /** The `failedReason` of a job the admin stopped: it is how such a job is recognized. */
  failedReason: 'Stopped by the admin',
  /** How often a running job reads whether it must stop. */
  pollMs: 2_000,
  /** Longer than the longest job (a convention test), so that a stop asked for is never lost. */
  keySeconds: 3 * 60 * 60,
} as const

export const QUEUE_JOBS_LIMITS = {
  /** Jobs read per queue and state: past it, the rest are only counted (`hidden`). */
  perQueueState: 20,
  /** How long a finished job stays in the view, so the admin sees how it ended. */
  recentMs: 10 * 60_000,
} as const
