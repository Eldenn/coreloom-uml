/** What `within` answers when the promise did not settle in time. */
export const TIMED_OUT = Symbol('timed out')

/**
 * `promise`, or `TIMED_OUT` once `ms` have passed; the timer never keeps the process alive. The
 * promise is not cancelled: it goes on, and a late rejection is handled by the race.
 */
export async function within<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), Math.max(ms, 0))
    timer.unref()
  })
  try {
    return await Promise.race([promise, deadline])
  } finally {
    clearTimeout(timer)
  }
}
