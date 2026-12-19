import app from '@adonisjs/core/services/app'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { OpenRepositorySandbox } from '#app/assistant/services/repository-sandbox'
import RepositorySandbox from '#app/assistant/services/repository-sandbox'
import { cloneAtCommit, type SourceCommit } from '#app/code-maps/services/code-source'
import { TokenFlow } from '#app/github/services/repository-token'
import {
  REQUIREMENT_REVIEW_LIMITS,
  REQUIREMENT_REVIEW_SANDBOX_METADATA,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import type User from '#app/users/models/user'

/*
 * The one sandbox of a requirement review session: opened (or reopened) by one request, which
 * clones the map's commit (`cloneAtCommit`: the installation token of a private repository goes
 * to that fetch alone and is revoked as soon as it answered) and then cuts the sandbox off every
 * network (`isolate`, required: a sandbox E2B does not confirm cut off is killed and never
 * recorded). Every later request resumes it (`resume`: a handle that refuses any secret) and cuts
 * it off again before reading anything, so no token ever reaches a sandbox in which a file of the
 * repository was read. E2B kills it `idleMs` after its last use (`onTimeout: 'kill'`, and killed
 * at once when E2B refuses a new delay). Which sandbox a session holds is a row
 * (`requirement_reviews.sandbox_id`), never a process's memory; a row forgets its sandbox only
 * once it is killed or gone, so a kill E2B did not answer is tried again by the sweep.
 */

/**
 * A new sandbox holding `target`'s commit, cut off every network: its id, or `unavailable` when
 * the commit could not be cloned, E2B started no sandbox or did not confirm it cut off.
 */
export async function openReviewSandbox(
  target: SourceCommit,
  user: User,
): Promise<string | 'unavailable'> {
  const cloned = await cloneAtCommit(
    target,
    user,
    {
      sandboxTimeoutMs: REQUIREMENT_REVIEW_LIMITS.idleMs,
      cloneTimeoutMs: REQUIREMENT_REVIEW_LIMITS.cloneTimeoutMs,
    },
    TokenFlow.RequirementReview,
    { onTimeout: 'kill', metadata: { ...REQUIREMENT_REVIEW_SANDBOX_METADATA } },
  )
  if (typeof cloned === 'string') return 'unavailable'
  if (!(await cloned.sandbox.isolate())) {
    await cloned.sandboxes.kill(cloned.sandbox.sandboxId)
    return 'unavailable'
  }
  return cloned.sandbox.sandboxId
}

/** Forgets a session's sandbox, unless another one was recorded meanwhile. */
async function forget(review: RequirementReview, sandboxId: string): Promise<void> {
  await RequirementReview.query()
    .where('id', review.id)
    .where('sandboxId', sandboxId)
    .update({ sandboxId: null, updatedAt: new Date() })
  if (review.sandboxId === sandboxId) review.sandboxId = null
}

/**
 * Kills a session's sandbox and forgets it once it is killed or gone; true then (or when it held
 * none), false when E2B did not answer: the row keeps it for the sweep.
 */
export async function killReviewSandbox(review: RequirementReview): Promise<boolean> {
  const sandboxId = review.sandboxId
  if (!sandboxId) return true
  const sandboxes = await app.container.make(RepositorySandbox)
  if (!(await sandboxes.kill(sandboxId))) return false
  await forget(review, sandboxId)
  return true
}

/** Kills these sandboxes (their rows already deleted: nothing to forget). Never throws. */
export async function killReviewSandboxes(sandboxIds: readonly string[]): Promise<void> {
  if (sandboxIds.length === 0) return
  const sandboxes = await app.container.make(RepositorySandbox)
  await Promise.all(sandboxIds.map((id) => sandboxes.kill(id).catch(() => false)))
}

/**
 * The sandboxes the sessions of these projects (or of this owner's projects) hold, read in the
 * transaction that deletes their rows, so that they are killed once it committed.
 */
export async function reviewSandboxesOf(
  scope: readonly number[] | { userId: number },
  client?: TransactionClientContract,
): Promise<string[]> {
  if (Array.isArray(scope) && scope.length === 0) return []
  const query = RequirementReview.query(client ? { client } : {})
    .whereNotNull('sandboxId')
    .select('sandboxId')
  if (Array.isArray(scope)) query.whereIn('projectId', [...scope])
  else query.where('userId', (scope as { userId: number }).userId)
  const rows = await query
  return rows.flatMap((row) => (row.sandboxId ? [row.sandboxId] : []))
}

/**
 * The session's sandbox, resumed (within `resumeTimeoutMs`) and cut off every network again,
 * awake `idleMs` at least; null when it is gone or was not confirmed cut off: it is killed, and
 * forgotten once E2B says so, and the browser reopens one. The handle refuses any secret
 * (`fresh: false`).
 */
export async function resumeReviewSandbox(
  review: RequirementReview,
): Promise<OpenRepositorySandbox | null> {
  const sandboxId = review.sandboxId
  if (!sandboxId) return null
  const sandboxes = await app.container.make(RepositorySandbox)
  const sandbox = await sandboxes.resume(
    sandboxId,
    REQUIREMENT_REVIEW_LIMITS.idleMs,
    REQUIREMENT_REVIEW_LIMITS.resumeTimeoutMs,
  )
  if (!sandbox || !(await sandbox.isolate())) {
    await killReviewSandbox(review)
    return null
  }
  return sandbox
}
