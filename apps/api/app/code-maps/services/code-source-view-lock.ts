import { randomUUID } from 'node:crypto'
import redis from '@adonisjs/redis/services/main'
import { CODE_SOURCE_VIEW_LIMITS } from '#app/code-maps/constants/code-map'

/** How long a slot is held at most: the life of the read's sandbox. */
const LOCK_SECONDS = Math.ceil(CODE_SOURCE_VIEW_LIMITS.sandboxTimeoutMs / 1000)

/** Deletes the key only while it is still that holder's (as `eval-lock.ts` does). */
const RELEASE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`

/** The Redis key of the user's one code panel read. */
export function sourceViewLockKey(userId: number): string {
  return `code-source-view:running:${userId}`
}

/**
 * Takes the user's one code panel read slot: its holder (a random id, to give it back), or null
 * when a read is already running. The key ends by itself with the sandbox, so a process that dies
 * mid-read never locks the user out.
 */
export async function acquireSourceView(userId: number): Promise<string | null> {
  const holder = randomUUID()
  const taken = await redis.set(sourceViewLockKey(userId), holder, 'EX', LOCK_SECONDS, 'NX')
  return taken === 'OK' ? holder : null
}

/**
 * Gives the slot back if `holder` still holds it: a read that outlived its slot never frees the
 * slot another read took since.
 */
export async function releaseSourceView(userId: number, holder: string): Promise<void> {
  await redis.eval(RELEASE, 1, sourceViewLockKey(userId), holder)
}
