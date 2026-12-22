import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { CodingTrialUsage } from '@coreloom-uml/llm'
import { DateTime } from 'luxon'
import { AI_RUN_LIMITS } from '#app/ai-runs/constants/ai-runs'
import {
  REQUIREMENT_REVIEW_LIMITS,
  RequirementReviewRefusal,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import {
  callBoundUsd,
  capReached,
  type ReviewCallKind,
  usageCost,
} from '#app/requirement-verdicts/services/review-cost'

/*
 * What a session spends, in its row, for every kind of call it makes (`ReviewCallKind`: a
 * verdict, a module's rule pass, each with its own bound and its own count, under the one cap):
 * before a call, its bound is reserved (`reserveCall`, under a lock on the row: ended, expired,
 * that kind's count and the cap checked, then the bound and one call of that kind added); after
 * it, the reservation is settled with what was measured (`settleCall`: real minus bound) in the
 * transaction that stores what the call produced (a verdict), or in one of its own (a rule pass,
 * which stores nothing, or what a failure may have been billed); a refusal before any call gives
 * the reservation back (`releaseCall`). A process that dies between leaves the bound counted: it
 * fails closed. Two requests at once cannot both pass the cap, whatever the Redis slot says.
 */

/** Whether a session is older than `maxAgeMs`, or, for a run's, than a run may last. */
export function reviewExpired(review: RequirementReview, now = DateTime.now()): boolean {
  const maxAgeMs = review.aiRunId ? AI_RUN_LIMITS.hardLimitMs : REQUIREMENT_REVIEW_LIMITS.maxAgeMs
  return now.diff(review.createdAt).toMillis() > maxAgeMs
}

/** A bound in dollars as reserved (0 for a provider with no price table). */
function reservedUsd(review: RequirementReview, bound: CodingTrialUsage): number {
  return callBoundUsd(review.providerKind, review.providerModel, bound) ?? 0
}

/** Adds `usage` (each part may be negative) and `usd` to the row, and `calls` to `kind`'s count. */
function add(
  review: RequirementReview,
  kind: ReviewCallKind,
  usage: CodingTrialUsage,
  usd: number,
  calls: number,
) {
  review.merge({
    inputTokens: review.inputTokens + usage.input,
    cachedInputTokens: review.cachedInputTokens + usage.cachedInput,
    cacheWriteTokens: review.cacheWriteTokens + usage.cacheWrite,
    outputTokens: review.outputTokens + usage.output,
    spentUsd: Math.max(0, review.spentUsd + usd),
    [kind.counter]: review[kind.counter] + calls,
  })
}

const minus = (a: CodingTrialUsage, b: CodingTrialUsage): CodingTrialUsage => ({
  input: a.input - b.input,
  cachedInput: a.cachedInput - b.cachedInput,
  cacheWrite: a.cacheWrite - b.cacheWrite,
  output: a.output - b.output,
})

const NONE: CodingTrialUsage = { input: 0, cachedInput: 0, cacheWrite: 0, output: 0 }

/** Why no call may start, decided in the session's row. */
export type ReservationRefusal =
  | typeof RequirementReviewRefusal.Ended
  | typeof RequirementReviewRefusal.Expired
  | typeof RequirementReviewRefusal.ReviewFull
  | typeof RequirementReviewRefusal.PassesFull
  | typeof RequirementReviewRefusal.CapReached

/**
 * Reserves the bound of one call of `kind` (`VERDICT_CALL`, `RULE_PASS_CALL`) in the session's
 * row: the session, or why no call may start (`ended`, `expired`, that kind's `full` refusal,
 * `cap_reached`).
 */
export async function reserveCall(
  reviewId: number,
  kind: ReviewCallKind,
): Promise<{ review: RequirementReview } | { refused: ReservationRefusal }> {
  return db.transaction(async (trx) => {
    const review = await RequirementReview.query({ client: trx })
      .where('id', reviewId)
      .forUpdate()
      .firstOrFail()
    if (review.endedAt) return { refused: RequirementReviewRefusal.Ended }
    if (reviewExpired(review)) return { refused: RequirementReviewRefusal.Expired }
    if (review[kind.counter] >= kind.max) return { refused: kind.full }
    if (capReached(review, kind.bound)) return { refused: RequirementReviewRefusal.CapReached }
    add(review, kind, kind.bound, reservedUsd(review, kind.bound), 1)
    review.useTransaction(trx)
    await review.save()
    return { review }
  })
}

/**
 * Gives back a reservation of `kind`: no call was made. A session deleted meanwhile has nothing
 * to give.
 */
export async function releaseCall(reviewId: number, kind: ReviewCallKind): Promise<void> {
  await db.transaction(async (trx) => {
    const review = await RequirementReview.query({ client: trx })
      .where('id', reviewId)
      .forUpdate()
      .first()
    if (!review) return
    add(review, kind, minus(NONE, kind.bound), -reservedUsd(review, kind.bound), -1)
    review.useTransaction(trx)
    await review.save()
  })
}

/**
 * Settles a reservation of `kind` with what the call used (`usage`, measured, or what a failure
 * may have been billed), in `trx` when given (the verdict's transaction), else in one of its own.
 */
export async function settleCall(
  reviewId: number,
  usage: CodingTrialUsage,
  kind: ReviewCallKind,
  trx?: TransactionClientContract,
): Promise<RequirementReview> {
  const settle = async (client: TransactionClientContract) => {
    const review = await RequirementReview.query({ client })
      .where('id', reviewId)
      .forUpdate()
      .firstOrFail()
    const usd = usageCost(review, usage) - reservedUsd(review, kind.bound)
    add(review, kind, minus(usage, kind.bound), usd, 0)
    review.useTransaction(client)
    await review.save()
    return review
  }
  return trx ? settle(trx) : db.transaction(settle)
}
