import { createHash } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import { AI_RUN_LIMITS } from '#app/ai-runs/constants/ai-runs'
import type { OpenRepositorySandbox } from '#app/assistant/services/repository-sandbox'
import RepositorySandbox from '#app/assistant/services/repository-sandbox'
import { CloneFailure, cloneAtCommit, type SourceCommit } from '#app/code-maps/services/code-source'
import { TokenFlow } from '#app/github/services/repository-token'
import {
  REQUIREMENT_REVIEW_LIMITS,
  REQUIREMENT_REVIEW_SANDBOX_METADATA,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import type User from '#app/users/models/user'
import env from '#start/env'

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
 * What a session's sandbox is created with, and what the sweep lists: its purpose, and the
 * instance that made it (the first 12 hex characters of the sha256 of `FRONTEND_URL`, a public
 * address, never a secret), so that two deployments sharing one E2B team never sweep each other's.
 */
export function reviewSandboxMetadata(): Record<string, string> {
  const instance = createHash('sha256').update(env.get('FRONTEND_URL')).digest('hex').slice(0, 12)
  return { ...REQUIREMENT_REVIEW_SANDBOX_METADATA, instance }
}

/**
 * How many sessions of `userId` hold a live sandbox (recorded, used within `idleMs`, neither
 * ended nor expired), but `except`'s (the session reopened, or the project whose open session an
 * opening ends).
 */
export async function liveSandboxCount(
  userId: number,
  except: { reviewId?: number; projectId?: number },
): Promise<number> {
  const now = Date.now()
  const query = RequirementReview.query()
    .where('userId', userId)
    .whereNotNull('sandboxId')
    .whereNull('endedAt')
    .where('sandboxUsedAt', '>=', new Date(now - REQUIREMENT_REVIEW_LIMITS.idleMs))
    .where((young) =>
      young
        .where((own) =>
          own
            .whereNull('aiRunId')
            .where('createdAt', '>=', new Date(now - REQUIREMENT_REVIEW_LIMITS.maxAgeMs)),
        )
        .orWhere((ofRun) =>
          ofRun
            .whereNotNull('aiRunId')
            .where('createdAt', '>=', new Date(now - AI_RUN_LIMITS.hardLimitMs)),
        ),
    )
  if (except.reviewId !== undefined) query.whereNot('id', except.reviewId)
  if (except.projectId !== undefined) query.whereNot('projectId', except.projectId)
  return (await query.select('id')).length
}

/**
 * A new sandbox holding `target`'s commit, cut off every network: its id, or why there is none
 * (`sandbox_unavailable` too when E2B did not confirm it cut off).
 */
export async function openReviewSandbox(
  target: SourceCommit,
  user: User,
): Promise<{ sandboxId: string } | { failed: CloneFailure }> {
  const cloned = await cloneAtCommit(
    target,
    user,
    {
      sandboxTimeoutMs: REQUIREMENT_REVIEW_LIMITS.idleMs,
      cloneTimeoutMs: REQUIREMENT_REVIEW_LIMITS.cloneTimeoutMs,
    },
    TokenFlow.RequirementReview,
    { onTimeout: 'kill', metadata: reviewSandboxMetadata() },
  )
  if ('failed' in cloned) return cloned
  if (!(await cloned.sandbox.isolate())) {
    await cloned.sandboxes.kill(cloned.sandbox.sandboxId)
    return { failed: CloneFailure.SandboxUnavailable }
  }
  return { sandboxId: cloned.sandbox.sandboxId }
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

/**
 * Runs `read` in the session's sandbox: marks it used (before the resume, so the sweep never kills
 * a sandbox a request is waking), resumes it and cuts it off again (`resumeReviewSandbox`), reads,
 * then lets it rest `idleMs` (killed rather than left paused when E2B refuses the delay, and then
 * forgotten at once). `sandbox_gone` when it is gone or not confirmed cut off before anything was
 * read, or when `read` answers `gone` (it is killed and forgotten).
 */
export async function readInReviewSandbox<T>(
  review: RequirementReview,
  read: (sandbox: OpenRepositorySandbox) => Promise<T | 'gone'>,
): Promise<T | 'sandbox_gone'> {
  await RequirementReview.query()
    .where('id', review.id)
    .update({ sandboxUsedAt: new Date(), updatedAt: new Date() })
  review.sandboxUsedAt = DateTime.now()
  const sandbox = await resumeReviewSandbox(review)
  if (!sandbox) return 'sandbox_gone'
  const result = await read(sandbox)
  if (result === 'gone') {
    await killReviewSandbox(review)
    return 'sandbox_gone'
  }
  if ((await sandbox.rest(REQUIREMENT_REVIEW_LIMITS.idleMs, 'kill')) === 'killed') {
    await killReviewSandbox(review)
  }
  return result
}
