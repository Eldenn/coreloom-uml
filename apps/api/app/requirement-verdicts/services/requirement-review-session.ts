import app from '@adonisjs/core/services/app'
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
 * repository was read. E2B kills it `idleMs` after its last use (`onTimeout: 'kill'`). Which
 * sandbox a session holds is a row (`requirement_reviews.sandbox_id`), never a process's memory.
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
    const sandboxes = await app.container.make(RepositorySandbox)
    await sandboxes.kill(cloned.sandbox.sandboxId)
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

/** Kills a session's sandbox (one already gone is no error) and forgets it. */
export async function killReviewSandbox(review: RequirementReview): Promise<void> {
  const sandboxId = review.sandboxId
  if (!sandboxId) return
  const sandboxes = await app.container.make(RepositorySandbox)
  await sandboxes.kill(sandboxId)
  await forget(review, sandboxId)
}

/**
 * The session's sandbox, resumed and cut off every network again, awake `idleMs` at least; null
 * when it is gone (or was not confirmed cut off, then killed): the session forgets it and the
 * browser reopens one. The handle refuses any secret (`fresh: false`).
 */
export async function resumeReviewSandbox(
  review: RequirementReview,
): Promise<OpenRepositorySandbox | null> {
  const sandboxId = review.sandboxId
  if (!sandboxId) return null
  const sandboxes = await app.container.make(RepositorySandbox)
  const sandbox = await sandboxes.resume(sandboxId, REQUIREMENT_REVIEW_LIMITS.idleMs)
  if (!sandbox) {
    await forget(review, sandboxId)
    return null
  }
  if (!(await sandbox.isolate())) {
    await sandboxes.kill(sandboxId)
    await forget(review, sandboxId)
    return null
  }
  return sandbox
}
