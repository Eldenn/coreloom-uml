// Promises that resolve once a value rendered on screen satisfies a condition: what a handler
// awaits so that it settles only after the render that shows its outcome. Pure (the timer is
// injected), so it runs in Node unit tests; `useWhenRendered` (model/use-when-rendered.ts) feeds
// it each committed value from an effect.

/** Starts a timer that calls `done` once; answers a function that stops it. */
export type StartTimer = (ms: number, done: () => void) => () => void

const browserTimer: StartTimer = (ms, done) => {
  const id = setTimeout(done, ms)
  return () => {
    clearTimeout(id)
  }
}

interface Waiter<T> {
  until: (value: T) => boolean
  resolve: () => void
  stop: () => void
}

export class ShownWaiters<T> {
  #latest: T
  #detached = false
  #waiters: Waiter<T>[] = []
  readonly #maxWaitMs: number
  readonly #startTimer: StartTimer

  constructor(initial: T, maxWaitMs: number, startTimer: StartTimer = browserTimer) {
    this.#latest = initial
    this.#maxWaitMs = maxWaitMs
    this.#startTimer = startTimer
  }

  /** The value now on screen: resolves every waiter it satisfies. */
  shown(value: T): void {
    this.#latest = value
    this.#waiters = this.#waiters.filter((waiter) => {
      if (!waiter.until(value)) return true
      waiter.stop()
      waiter.resolve()
      return false
    })
  }

  /**
   * Resolves once a value shown satisfies `until` (at once when the one on screen does, or when
   * nothing is on screen any more), or after the longest wait: never rejects, so a handler never
   * hangs on a render that does not come.
   */
  wait(until: (value: T) => boolean): Promise<void> {
    if (this.#detached || until(this.#latest)) return Promise.resolve()
    return new Promise<void>((resolve) => {
      const waiter: Waiter<T> = { until, resolve, stop: () => undefined }
      waiter.stop = this.#startTimer(this.#maxWaitMs, () => {
        this.#waiters = this.#waiters.filter((other) => other !== waiter)
        resolve()
      })
      this.#waiters.push(waiter)
    })
  }

  /** The component that renders the value is mounted (again). */
  attach(): void {
    this.#detached = false
  }

  /**
   * The component is gone: nothing it renders can satisfy a waiter any more, so every one resolves
   * now, and so does every later wait until it is attached again.
   */
  detach(): void {
    this.#detached = true
    for (const waiter of this.#waiters) {
      waiter.stop()
      waiter.resolve()
    }
    this.#waiters = []
  }

  /** How many still wait (for the tests). */
  get waiting(): number {
    return this.#waiters.length
  }
}
