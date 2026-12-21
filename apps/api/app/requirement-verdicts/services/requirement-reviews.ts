import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import type CodeMap from '#app/code-maps/models/code-map'
import type { SourceCommit } from '#app/code-maps/services/code-source'
import { findOwnedProject } from '#app/projects/services/owned-project'
import { RequirementLinkState } from '#app/requirement-verdicts/constants/requirement-code-links'
import {
  REQUIREMENT_REVIEW_CAP,
  REQUIREMENT_REVIEW_LIMITS,
  RequirementReviewRefusal,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementCodeLink from '#app/requirement-verdicts/models/requirement-code-link'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import type { LinkNode } from '#app/requirement-verdicts/services/linkable-nodes'
import {
  acquireOpening,
  acquireReview,
  releaseOpening,
  releaseReview,
} from '#app/requirement-verdicts/services/requirement-review-lock'
import {
  killReviewSandbox,
  killReviewSandboxes,
  liveSandboxCount,
  openReviewSandbox,
} from '#app/requirement-verdicts/services/requirement-review-session'
import {
  lockProjectVerdicts,
  readableNodes,
} from '#app/requirement-verdicts/services/requirement-verdicts'
import { reviewPrice, roundSpent } from '#app/requirement-verdicts/services/review-cost'
import { reviewExpired } from '#app/requirement-verdicts/services/review-spend'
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
    expired: reviewExpired(review),
    createdAt: review.createdAt.toISO() ?? '',
  }
}

/** The session with this id if `user` owns its project, else null: callers answer 404. */
export async function findOwnedReview(id: number, user: User): Promise<RequirementReview | null> {
  const review = await RequirementReview.find(id)
  if (!review) return null
  return (await findOwnedProject(review.projectId, user)) ? review : null
}

/**
 * Ends a session (a targeted update: a session ended once stays ended whatever another request
 * wrote) and kills its sandbox, forgotten once E2B says it is killed or gone.
 */
export async function endReview(review: RequirementReview): Promise<void> {
  await RequirementReview.query()
    .where('id', review.id)
    .whereNull('endedAt')
    .update({ endedAt: new Date(), updatedAt: new Date() })
  if (review.endedAt === null) review.endedAt = DateTime.now()
  await killReviewSandbox(review)
}

/** Why an opening or a reopening refused. */
export type OpeningRefusal =
  | typeof RequirementReviewRefusal.Busy
  | typeof RequirementReviewRefusal.TooManyReviews
  | typeof RequirementReviewRefusal.Unavailable
  | typeof RequirementReviewRefusal.Ended
  | typeof RequirementReviewRefusal.Expired

/**
 * Opens a project's session on `codeMap` at `target`: the account's opening slot first (`busy`),
 * then the sandbox (cloned and cut off, outside any database lock), then, under the project's
 * verdict lock, the project's open session ended and the new one stored (the partial unique index
 * holds the rule too). The ended session's sandbox is killed after the commit. A sandbox that
 * could not be recorded is killed. `aiRunId` is the run the session is opened for, if any.
 */
export async function openReview(
  project: { id: number; userId: number },
  codeMap: CodeMap,
  target: SourceCommit,
  provider: { kind: string; model: string },
  capUsd: number | undefined,
  user: User,
  aiRunId?: number,
): Promise<{ review: RequirementReview } | { refused: OpeningRefusal }> {
  const holder = await acquireOpening(user.id)
  if (!holder) return { refused: RequirementReviewRefusal.Busy }
  try {
    // Checked under the account's opening slot: two openings cannot both pass it.
    if (
      (await liveSandboxCount(user.id, { projectId: project.id })) >=
      REQUIREMENT_REVIEW_LIMITS.sandboxesPerAccount
    ) {
      return { refused: RequirementReviewRefusal.TooManyReviews }
    }
    const sandboxId = await openReviewSandbox(target, user)
    if (sandboxId === 'unavailable') return { refused: RequirementReviewRefusal.Unavailable }
    const priced = reviewPrice(provider.kind, provider.model) !== null
    let ended: string[] = []
    try {
      const review = await db.transaction(async (trx) => {
        await lockProjectVerdicts(project.id, trx)
        const open = await RequirementReview.query({ client: trx })
          .where('projectId', project.id)
          .whereNull('endedAt')
          .forUpdate()
        ended = open.flatMap((row) => (row.sandboxId ? [row.sandboxId] : []))
        if (open.length) {
          await RequirementReview.query({ client: trx })
            .whereIn(
              'id',
              open.map((row) => row.id),
            )
            .update({ endedAt: new Date(), sandboxId: null, updatedAt: new Date() })
        }
        return RequirementReview.create(
          {
            projectId: project.id,
            userId: project.userId,
            aiRunId: aiRunId ?? null,
            codeMapId: codeMap.id,
            repositoryUrl: target.repository.url,
            commit: target.commit,
            providerKind: provider.kind,
            providerModel: provider.model,
            capUsd: priced ? (capUsd ?? REQUIREMENT_REVIEW_CAP.defaultUsd) : null,
            capTokens: priced ? null : REQUIREMENT_REVIEW_CAP.unpricedTokens,
            spentUsd: 0,
            inputTokens: 0,
            cachedInputTokens: 0,
            cacheWriteTokens: 0,
            outputTokens: 0,
            calls: 0,
            sandboxId,
            sandboxUsedAt: DateTime.now(),
            endedAt: null,
          },
          { client: trx },
        )
      })
      // The ended sessions forgot their sandboxes in the transaction: a kill E2B does not answer
      // is left to the sweep, which kills the sandboxes no row records.
      await killReviewSandboxes(ended)
      return { review }
    } catch (error) {
      await killReviewSandboxes([sandboxId])
      throw error
    }
  } finally {
    await releaseOpening(user.id, holder)
  }
}

/**
 * A new sandbox for a session whose sandbox is gone: the session's slot (`busy` while a verdict
 * runs), the account's opening slot (`busy`), the session neither ended nor expired, the old
 * sandbox killed, then a new one cloned and cut off the same way and recorded only while the
 * session is still open.
 */
export async function reopenReview(
  review: RequirementReview,
  target: SourceCommit,
  user: User,
): Promise<{ review: RequirementReview } | { refused: OpeningRefusal }> {
  const slot = await acquireReview(review.id)
  if (!slot) return { refused: RequirementReviewRefusal.Busy }
  try {
    const holder = await acquireOpening(user.id)
    if (!holder) return { refused: RequirementReviewRefusal.Busy }
    try {
      await review.refresh()
      if (review.endedAt) return { refused: RequirementReviewRefusal.Ended }
      if (reviewExpired(review)) return { refused: RequirementReviewRefusal.Expired }
      if (
        (await liveSandboxCount(user.id, { reviewId: review.id })) >=
        REQUIREMENT_REVIEW_LIMITS.sandboxesPerAccount
      ) {
        return { refused: RequirementReviewRefusal.TooManyReviews }
      }
      await killReviewSandbox(review)
      const sandboxId = await openReviewSandbox(target, user)
      if (sandboxId === 'unavailable') return { refused: RequirementReviewRefusal.Unavailable }
      const recorded = await RequirementReview.query()
        .where('id', review.id)
        .whereNull('endedAt')
        .update({ sandboxId, sandboxUsedAt: new Date(), updatedAt: new Date() })
      if (Number(recorded[0] ?? 0) === 0) {
        await killReviewSandboxes([sandboxId])
        return { refused: RequirementReviewRefusal.Ended }
      }
      await review.refresh()
      return { review }
    } finally {
      await releaseOpening(user.id, holder)
    }
  } finally {
    await releaseReview(review.id, slot)
  }
}

/**
 * The project's requirements with a confirmed link whose node is in `nodes` (the newest ready
 * map's), split in two: those with at least one node naming a file a verdict can read, and those
 * whose linked nodes are all folders (a domain, a module) or outside the repository.
 */
export async function judgeableRequirements(
  projectId: number,
  nodes: ReadonlyMap<string, LinkNode>,
): Promise<{ readable: number[]; unreadable: number[] }> {
  const links = await RequirementCodeLink.query()
    .where('projectId', projectId)
    .where('state', RequirementLinkState.Confirmed)
    .whereNull('orphanedAt')
    .orderBy('requirementId', 'asc')
  const byRequirement = new Map<number, { key: string; node: LinkNode }[]>()
  for (const link of links) {
    const node = nodes.get(link.codeKey)
    if (!node) continue
    const list = byRequirement.get(link.requirementId) ?? []
    list.push({ key: link.codeKey, node })
    byRequirement.set(link.requirementId, list)
  }
  const readable: number[] = []
  const unreadable: number[] = []
  for (const [requirementId, linked] of byRequirement) {
    if (readableNodes(linked).length) readable.push(requirementId)
    else unreadable.push(requirementId)
  }
  return { readable, unreadable }
}
