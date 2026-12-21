import redis from '@adonisjs/redis/services/main'
import type { Job as BullJob } from 'bullmq'
import { UnrecoverableError } from 'bullmq'
import { JOB_STOP } from '#app/queue-jobs/constants/queue-jobs'

/** How a job the admin stopped ends: BullMQ never retries it, and its reason says it was stopped. */
export class JobStopped extends UnrecoverableError {
  constructor() {
    super(JOB_STOP.failedReason)
    // BullMQ also recognizes the error by this name, whichever copy of it the worker loaded.
    this.name = 'UnrecoverableError'
  }
}

export const stopKey = (queueName: string, jobId: string) => `queue-jobs:stop:${queueName}:${jobId}`

/** Asks the worker that runs this job to stop it. The key ends by itself if nothing reads it. */
export async function requestStop(queueName: string, jobId: string): Promise<void> {
  await redis.set(stopKey(queueName, jobId), '1', 'EX', JOB_STOP.keySeconds)
}

export async function clearStop(queueName: string, jobId: string): Promise<void> {
  await redis.del(stopKey(queueName, jobId))
}

/**
 * Runs a job's work so that the admin can stop it: `work` gets a signal aborted once the stop was
 * asked for, and checks it where it can end cleanly (`signal.throwIfAborted()`, `stoppableFetch`).
 * Work that fails after that ends as `JobStopped`; work already past its last check just ends.
 * Without a BullMQ job (a spec calling `process()`), nothing can stop it and Redis is not read.
 */
export async function stoppable<T>(
  job: BullJob | undefined,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  const { signal } = controller
  const id = job?.id
  if (!job || !id) return work(signal)

  const check = async () => {
    // Redis not answering is not a reason to stop.
    const asked = await redis.exists(stopKey(job.queueName, id)).catch(() => 0)
    if (asked && !signal.aborted) controller.abort(new JobStopped())
  }
  const timer = setInterval(() => void check(), JOB_STOP.pollMs)
  try {
    await check()
    signal.throwIfAborted()
    return await work(signal)
  } catch (error) {
    // Asked since the last poll: a failure now must not be retried either.
    await check()
    throw signal.aborted ? new JobStopped() : error
  } finally {
    clearInterval(timer)
    await clearStop(job.queueName, id).catch(() => undefined)
  }
}

/** `fetch` that starts nothing once the signal is aborted, and ends the request under way. */
export function stoppableFetch(fetchFn: typeof fetch, signal: AbortSignal): typeof fetch {
  return async (input, init) => {
    signal.throwIfAborted()
    const signals = init?.signal ? [init.signal, signal] : [signal]
    return fetchFn(input, { ...init, signal: AbortSignal.any(signals) })
  }
}
