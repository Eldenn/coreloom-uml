import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { CodingTrialUsage } from '@coreloom-uml/llm'
import { DateTime } from 'luxon'
import {
  REQUIREMENT_REVIEW_LIMITS,
  RequirementReviewRefusal,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import {
  callBoundUsd,
  capReached,
  usageCost,
  VERDICT_CALL_BOUND,
} from '#app/requirement-verdicts/services/review-cost'

/*
 * What a session spends, in its row: before a call, its bound is reserved (`reserveCall`, under
 * a lock on the row: ended, expired, full and the cap checked, then the bound and one call
 * added); after it, the reservation is settled with what was measured (`settleCall`: real minus
 * bound) in the transaction that stores the verdict, or with what a failure may have been billed;
 * a refusal before any call gives the reservation back (`releaseCall`). A process that dies
 * between leaves the bound counted: it fails closed. Two requests at once cannot both pass the
 * cap, whatever the Redis slot says.
 */

/** Whether a session is older than `maxAgeMs`. */
export function reviewExpired(review: RequirementReview, now = DateTime.now()): boolean {
  return now.diff(review.createdAt).toMillis() > REQUIREMENT_REVIEW_LIMITS.maxAgeMs
}

/** The bound in dollars as reserved (0 for a provider with no price table). */
function reservedUsd(review: RequirementReview): number {
  return callBoundUsd(review.providerKind, review.providerModel) ?? 0
}

/** Adds `usage` (each part may be negative) and `usd` to the row, and `calls`. */
function add(review: RequirementReview, usage: CodingTrialUsage, usd: number, calls: number) {
  review.merge({
    inputTokens: review.inputTokens + usage.input,
    cachedInputTokens: review.cachedInputTokens + usage.cachedInput,
    cacheWriteTokens: review.cacheWriteTokens + usage.cacheWrite,
    outputTokens: review.outputTokens + usage.output,
    spentUsd: Math.max(0, review.spentUsd + usd),
    calls: review.calls + calls,
  })
}

const minus = (a: CodingTrialUsage, b: CodingTrialUsage): CodingTrialUsage => ({
  input: a.input - b.input,
  cachedInput: a.cachedInput - b.cachedInput,
  cacheWrite: a.cacheWrite - b.cacheWrite,
  output: a.output - b.output,
})

const NONE: CodingTrialUsage = { input: 0, cachedInput: 0, cacheWrite: 0, output: 0 }

/**
 * Reserves one call's bound in the session's row: the session, or why no call may start
 * (`ended`, `expired`, `review_full`, `cap_reached`).
 */
export async function reserveCall(reviewId: number): Promise<
  | { review: RequirementReview }
  | {
      refused:
        | typeof RequirementReviewRefusal.Ended
        | typeof RequirementReviewRefusal.Expired
        | typeof RequirementReviewRefusal.ReviewFull
        | typeof RequirementReviewRefusal.CapReached
    }
> {
  return db.transaction(async (trx) => {
    const review = await RequirementReview.query({ client: trx })
      .where('id', reviewId)
      .forUpdate()
      .firstOrFail()
    if (review.endedAt) return { refused: RequirementReviewRefusal.Ended }
    if (reviewExpired(review)) return { refused: RequirementReviewRefusal.Expired }
    if (review.calls >= REQUIREMENT_REVIEW_LIMITS.requirementsPerReview) {
      return { refused: RequirementReviewRefusal.ReviewFull }
    }
    if (capReached(review)) return { refused: RequirementReviewRefusal.CapReached }
    add(review, VERDICT_CALL_BOUND, reservedUsd(review), 1)
    review.useTransaction(trx)
    await review.save()
    return { review }
  })
}

/** Gives a reservation back: no call was made. A session deleted meanwhile has nothing to give. */
export async function releaseCall(reviewId: number): Promise<void> {
  await db.transaction(async (trx) => {
    const review = await RequirementReview.query({ client: trx })
      .where('id', reviewId)
      .forUpdate()
      .first()
    if (!review) return
    add(review, minus(NONE, VERDICT_CALL_BOUND), -reservedUsd(review), -1)
    review.useTransaction(trx)
    await review.save()
  })
}

/**
 * Settles a reservation with what the call used (`usage`, measured, or what a failure may have
 * been billed), in `trx` when given (the verdict's transaction), else in one of its own.
 */
export async function settleCall(
  reviewId: number,
  usage: CodingTrialUsage,
  trx?: TransactionClientContract,
): Promise<RequirementReview> {
  const settle = async (client: TransactionClientContract) => {
    const review = await RequirementReview.query({ client })
      .where('id', reviewId)
      .forUpdate()
      .firstOrFail()
    add(review, minus(usage, VERDICT_CALL_BOUND), usageCost(review, usage) - reservedUsd(review), 0)
    review.useTransaction(client)
    await review.save()
    return review
  }
  return trx ? settle(trx) : db.transaction(settle)
}
