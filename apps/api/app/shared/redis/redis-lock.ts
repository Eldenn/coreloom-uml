import { randomUUID } from 'node:crypto'
import redis from '@adonisjs/redis/services/main'

/** Releases the lock only while it is still ours (it may have ended and been taken again). */
const RELEASE = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0`

export type RedisLockOptions = {
  key: string
  /** The lock ends by itself after this long, should its holder die. */
  ttlMs: number
  /** How long to wait for the holder before: 0 to try once. */
  waitMs: number
  retryMs: number
  /** A caller that went away stops waiting: the signal's reason is thrown. */
  signal?: AbortSignal
}

export type RedisLockResult<T> = { acquired: true; value: T } | { acquired: false }

/** Runs `use` holding the lock; `acquired: false` when it stayed busy for `waitMs`. */
export async function withRedisLock<T>(
  options: RedisLockOptions,
  use: () => Promise<T>,
): Promise<RedisLockResult<T>> {
  const { key, signal } = options
  const holder = randomUUID()
  if (!(await acquire(options, holder))) return { acquired: false }
  try {
    signal?.throwIfAborted()
    return { acquired: true, value: await use() }
  } finally {
    // A failure is left to the lock's own end, never to hide the result.
    await redis.eval(RELEASE, 1, key, holder).catch(() => {})
  }
}

async function acquire(options: RedisLockOptions, holder: string): Promise<boolean> {
  const { key, ttlMs, waitMs, retryMs, signal } = options
  const until = Date.now() + waitMs
  for (;;) {
    signal?.throwIfAborted()
    if ((await redis.set(key, holder, 'PX', ttlMs, 'NX')) === 'OK') return true
    if (Date.now() >= until) return false
    await new Promise((resolve) => setTimeout(resolve, retryMs))
  }
}
