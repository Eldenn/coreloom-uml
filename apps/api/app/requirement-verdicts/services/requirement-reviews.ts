import { DateTime } from 'luxon'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { findOwnedProject } from '#app/projects/services/owned-project'
import { RequirementLinkState } from '#app/requirement-verdicts/constants/requirement-code-links'
import RequirementCodeLink from '#app/requirement-verdicts/models/requirement-code-link'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import { killReviewSandbox } from '#app/requirement-verdicts/services/requirement-review-session'
import { roundSpent } from '#app/requirement-verdicts/services/review-cost'
import type { RequirementReviewOutput } from '#app/requirement-verdicts/validators/requirement-reviews-output'
import type User from '#app/users/models/user'

export const REQUIREMENT_REVIEW_NOT_FOUND = {
  error: { message: 'Requirement review not found' },
} as const

/** The one way a session leaves the API: what it spent, its cap, whether it holds a sandbox. */
export function serializeReview(review: RequirementReview): RequirementReviewOutput {
  return {
    id: review.id,
    projectId: review.projectId,
    codeMapId: review.codeMapId,
    commit: review.commit,
    provider: { kind: review.providerKind, model: review.providerModel },
    capUsd: review.capUsd,
    capTokens: review.capTokens,
    spentUsd: roundSpent(review.spentUsd),
    tokens: {
      input: review.inputTokens,
      cachedInput: review.cachedInputTokens,
      cacheWrite: review.cacheWriteTokens,
      output: review.outputTokens,
    },
    calls: review.calls,
    sandboxHeld: review.sandboxId !== null,
    ended: review.endedAt !== null,
    createdAt: review.createdAt.toISO() ?? '',
  }
}

/** The session with this id if `user` owns its project, else null: callers answer 404. */
export async function findOwnedReview(id: number, user: User): Promise<RequirementReview | null> {
  const review = await RequirementReview.find(id)
  if (!review) return null
  return (await findOwnedProject(review.projectId, user)) ? review : null
}

/** Ends a session: its sandbox is killed and forgotten, and no verdict is judged in it again. */
export async function endReview(review: RequirementReview): Promise<void> {
  await killReviewSandbox(review)
  if (review.endedAt === null) {
    review.merge({ endedAt: DateTime.now() })
    await review.save()
  }
}

/** Ends the project's sessions still open: a project reviews in one session at a time. */
export async function endOpenReviews(projectId: number): Promise<void> {
  const open = await RequirementReview.query().where('projectId', projectId).whereNull('endedAt')
  for (const review of open) await endReview(review)
}

/**
 * The requirements a session can judge: those of the project with a confirmed link whose node is
 * in the project's newest ready map (not orphaned), by id.
 */
export async function judgeableRequirementIds(projectId: number): Promise<number[]> {
  const rows = await RequirementCodeLink.query()
    .where('projectId', projectId)
    .where('state', RequirementLinkState.Confirmed)
    .whereNull('orphanedAt')
    .distinct('requirementId')
    .orderBy('requirementId', 'asc')
  return rows.map((row) => row.requirementId)
}

/** Whether the session's map is still the project's newest ready map. */
export async function reviewMapIsCurrent(review: RequirementReview): Promise<boolean> {
  const latest = await latestReadyCodeMap(review.projectId)
  return latest !== null && latest.id === review.codeMapId
}
