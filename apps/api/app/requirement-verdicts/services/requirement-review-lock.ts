import { randomUUID } from 'node:crypto'
import redis from '@adonisjs/redis/services/main'
import { REQUIREMENT_REVIEW_LOCK_SECONDS } from '#app/requirement-verdicts/constants/requirement-reviews'

/** Deletes the key only while it is still that holder's (as `code-source-view-lock.ts` does). */
const RELEASE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`

/** The Redis key of a session's one running verdict. */
export function reviewLockKey(reviewId: number): string {
  return `requirement-review:running:${String(reviewId)}`
}

/**
 * Takes the session's one verdict slot: its holder (a random id, to give it back), or null when
 * a verdict of the session is already running. The key ends by itself, so a process that dies
 * mid-call never locks the session.
 */
export async function acquireReview(reviewId: number): Promise<string | null> {
  const holder = randomUUID()
  const taken = await redis.set(
    reviewLockKey(reviewId),
    holder,
    'EX',
    REQUIREMENT_REVIEW_LOCK_SECONDS,
    'NX',
  )
  return taken === 'OK' ? holder : null
}

/** Gives the slot back if `holder` still holds it. */
export async function releaseReview(reviewId: number, holder: string): Promise<void> {
  await redis.eval(RELEASE, 1, reviewLockKey(reviewId), holder)
}
