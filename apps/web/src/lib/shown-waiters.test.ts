import { describe, expect, it } from 'vitest'

import { ShownWaiters, type StartTimer } from '@/lib/shown-waiters'

/** A timer the test fires by hand. */
function manualTimer() {
  const pending = new Set<() => void>()
  const start: StartTimer = (_ms, done) => {
    pending.add(done)
    return () => {
      pending.delete(done)
    }
  }
  const fire = () => {
    for (const done of [...pending]) {
      pending.delete(done)
      done()
    }
  }
  return {
    start,
    fire,
    get running() {
      return pending.size
    },
  }
}

/** Whether the promise has resolved, once the microtasks have run. */
async function settled(promise: Promise<void>): Promise<boolean> {
  let done = false
  void promise.then(() => {
    done = true
  })
  await Promise.resolve()
  await Promise.resolve()
  return done
}

describe('ShownWaiters', () => {
  it('resolves at once when the value on screen already satisfies it', async () => {
    const timer = manualTimer()
    const waiters = new ShownWaiters('accepted', 3000, timer.start)
    expect(await settled(waiters.wait((v) => v === 'accepted'))).toBe(true)
    expect(timer.running).toBe(0)
  })

  it('waits for the render that shows the outcome, not the answer that holds it', async () => {
    const timer = manualTimer()
    const waiters = new ShownWaiters('pending', 3000, timer.start)
    const wait = waiters.wait((v) => v === 'accepted')
    expect(await settled(wait)).toBe(false)
    // The proposal read again, still showing the operation pending (an older read).
    waiters.shown('pending')
    expect(await settled(wait)).toBe(false)
    waiters.shown('accepted')
    expect(await settled(wait)).toBe(true)
    expect(waiters.waiting).toBe(0)
    expect(timer.running).toBe(0)
  })

  it('settles anyway after the longest wait, so a handler never hangs', async () => {
    const timer = manualTimer()
    const waiters = new ShownWaiters('pending', 3000, timer.start)
    const wait = waiters.wait((v) => v === 'accepted')
    timer.fire()
    expect(await settled(wait)).toBe(true)
    expect(waiters.waiting).toBe(0)
  })

  it('never keeps a handler waiting on a card that is gone', async () => {
    const timer = manualTimer()
    const waiters = new ShownWaiters('pending', 3000, timer.start)
    const wait = waiters.wait((v) => v === 'accepted')
    waiters.detach()
    expect(await settled(wait)).toBe(true)
    expect(timer.running).toBe(0)
    expect(await settled(waiters.wait((v) => v === 'accepted'))).toBe(true)
    waiters.attach()
    expect(await settled(waiters.wait((v) => v === 'accepted'))).toBe(false)
  })

  it('keeps the waiters a render does not satisfy', async () => {
    const timer = manualTimer()
    const waiters = new ShownWaiters(0, 3000, timer.start)
    const one = waiters.wait((v) => v >= 1)
    const two = waiters.wait((v) => v >= 2)
    waiters.shown(1)
    expect(await settled(one)).toBe(true)
    expect(await settled(two)).toBe(false)
    expect(waiters.waiting).toBe(1)
  })
})
