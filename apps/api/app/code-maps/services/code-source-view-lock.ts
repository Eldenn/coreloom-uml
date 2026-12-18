import redis from '@adonisjs/redis/services/main'
import { CODE_SOURCE_VIEW_LIMITS } from '#app/code-maps/constants/code-map'

/** How long a slot is held at most: the life of the read's sandbox. */
const LOCK_SECONDS = Math.ceil(CODE_SOURCE_VIEW_LIMITS.sandboxTimeoutMs / 1000)

/** The Redis key of the user's one code panel read. */
export function sourceViewLockKey(userId: number): string {
  return `code-source-view:running:${userId}`
}

/**
 * Takes the user's one code panel read slot: false when a read is already running. The key ends
 * by itself with the sandbox, so a process that dies mid-read never locks the user out.
 */
export async function acquireSourceView(userId: number): Promise<boolean> {
  return (await redis.set(sourceViewLockKey(userId), '1', 'EX', LOCK_SECONDS, 'NX')) === 'OK'
}

export async function releaseSourceView(userId: number): Promise<void> {
  await redis.del(sourceViewLockKey(userId))
}
