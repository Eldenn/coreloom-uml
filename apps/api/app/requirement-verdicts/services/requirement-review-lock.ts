import { randomUUID } from 'node:crypto'
import redis from '@adonisjs/redis/services/main'
import {
  REQUIREMENT_REVIEW_LOCK_SECONDS,
  REQUIREMENT_REVIEW_OPEN_LOCK_SECONDS,
} from '#app/requirement-verdicts/constants/requirement-reviews'

/*
 * Redis slots of the requirement reviews, each released only by its holder (as
 * `code-source-view-lock.ts` does) and ending by itself, so a process that dies mid-request never
 * locks anything for long: one verdict or reopening at a time per session (`acquireReview`), one
 * opening or reopening at a time per account (`acquireOpening`). They spare a second request the
 * work; what money a session may spend is decided in its row (`reserveCall`).
 */

/** Deletes the key only while it is still that holder's. */
const RELEASE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`

/** The Redis key of a session's one running verdict or reopening. */
export function reviewLockKey(reviewId: number): string {
  return `requirement-review:running:${String(reviewId)}`
}

/** The Redis key of an account's one running opening or reopening. */
export function openingLockKey(userId: number): string {
  return `requirement-review:opening:${String(userId)}`
}

async function acquire(key: string, seconds: number): Promise<string | null> {
  const holder = randomUUID()
  const taken = await redis.set(key, holder, 'EX', seconds, 'NX')
  return taken === 'OK' ? holder : null
}

async function release(key: string, holder: string): Promise<void> {
  await redis.eval(RELEASE, 1, key, holder)
}

/** Takes the session's slot: its holder, or null when a verdict or reopening of it runs. */
export function acquireReview(reviewId: number): Promise<string | null> {
  return acquire(reviewLockKey(reviewId), REQUIREMENT_REVIEW_LOCK_SECONDS)
}

/** Gives the session's slot back if `holder` still holds it. */
export function releaseReview(reviewId: number, holder: string): Promise<void> {
  return release(reviewLockKey(reviewId), holder)
}

/** Takes the account's opening slot: its holder, or null when one of its openings runs. */
export function acquireOpening(userId: number): Promise<string | null> {
  return acquire(openingLockKey(userId), REQUIREMENT_REVIEW_OPEN_LOCK_SECONDS)
}

/** Gives the account's opening slot back if `holder` still holds it. */
export function releaseOpening(userId: number, holder: string): Promise<void> {
  return release(openingLockKey(userId), holder)
}
