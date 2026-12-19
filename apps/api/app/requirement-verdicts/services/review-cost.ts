import { type CodingTrialUsage, verdictCallBound } from '@coreloom-uml/llm'
import type { EvalPrice } from '#app/convention-evals/constants/eval-prices'
import { costOf, priceOf, totalTokens } from '#app/convention-evals/services/eval-cost'
import type { ProviderKind } from '#app/llm-connections/constants/llm-connections'
import {
  REQUIREMENT_REVIEW_CAP,
  REQUIREMENT_REVIEW_LIMITS,
  VERDICT_PROMPT_BOUNDS,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import type RequirementReview from '#app/requirement-verdicts/models/requirement-review'

/*
 * What a requirement review costs, priced as the convention tests price a run (`priceOf`, the
 * dated `EVAL_PRICES`). One verdict call has a real bound (`VERDICT_CALL_BOUND`: one token per
 * UTF-8 byte of all it may send, the SDK's margin and the most it may answer); a session reserves
 * that bound before each call and settles the measured usage after it (`reserveCall`,
 * `settleCall`), so no call starts when it could pass the cap, even with two requests at once.
 */

/** The most one verdict call may use: a bound, not an estimate. */
export const VERDICT_CALL_BOUND: CodingTrialUsage = verdictCallBound(
  VERDICT_PROMPT_BOUNDS,
  REQUIREMENT_REVIEW_LIMITS.outputTokens,
)

/** The price of the provider, or null for a kind with no price table (capped in tokens). */
export function reviewPrice(kind: string, model: string): EvalPrice | null {
  return priceOf(kind as ProviderKind, model)
}

/** Dollars as stored (`decimal(12, 6)`), rounded up so that a reservation never falls short. */
export const ceilUsd = (usd: number) => Math.ceil(usd * 1_000_000 - 1e-9) / 1_000_000

/** A session's spending as answered and logged: to the millionth of a dollar, as stored. */
export const roundSpent = (usd: number) => Math.round(usd * 1_000_000) / 1_000_000

/** The cost of `usage` with this provider; 0 for a provider with no price table. */
export function costWith(kind: string, model: string, usage: CodingTrialUsage): number {
  const price = reviewPrice(kind, model)
  return price ? costOf(usage, price) : 0
}

/** The cost of `usage` with the session's provider; 0 for a provider with no price table. */
export function usageCost(review: RequirementReview, usage: CodingTrialUsage): number {
  return costWith(review.providerKind, review.providerModel, usage)
}

/** The tokens a session counted so far (reservations included). */
export function spentUsage(review: RequirementReview): CodingTrialUsage {
  return {
    input: review.inputTokens,
    cachedInput: review.cachedInputTokens,
    cacheWrite: review.cacheWriteTokens,
    output: review.outputTokens,
  }
}

/**
 * Whether the next call could pass the session's cap: what it counted so far plus
 * `VERDICT_CALL_BOUND`, in US dollars for a priced provider, in tokens for one capped in tokens.
 */
export function capReached(review: RequirementReview): boolean {
  const price = reviewPrice(review.providerKind, review.providerModel)
  if (price && review.capUsd !== null) {
    return review.spentUsd + ceilUsd(costOf(VERDICT_CALL_BOUND, price)) > review.capUsd + 1e-9
  }
  const cap = review.capTokens ?? 0
  return totalTokens(spentUsage(review)) + totalTokens(VERDICT_CALL_BOUND) > cap
}

/** What one call may cost with this provider, in dollars (null when it has no price table). */
export function callBoundUsd(kind: string, model: string): number | null {
  const price = reviewPrice(kind, model)
  return price ? ceilUsd(costOf(VERDICT_CALL_BOUND, price)) : null
}

/** The lowest cap a session of this provider may take: `minUsd`, or one call when higher. */
export function minCapUsd(kind: string, model: string): number {
  return Math.max(REQUIREMENT_REVIEW_CAP.minUsd, callBoundUsd(kind, model) ?? 0)
}

/**
 * The worst case of a session judging `count` requirements, for the estimate route: one call's
 * bound, the total, and how many requirements `capUsd` (the default when absent; the token cap
 * for a provider with no price table) allows at worst.
 */
export function reviewEstimate(count: number, kind: string, model: string, capUsd?: number) {
  const perCallUsd = callBoundUsd(kind, model)
  const perCallTokens = totalTokens(VERDICT_CALL_BOUND)
  const cap = capUsd ?? REQUIREMENT_REVIEW_CAP.defaultUsd
  return {
    priced: perCallUsd !== null,
    perCall: {
      inputTokens: VERDICT_CALL_BOUND.input,
      outputTokens: VERDICT_CALL_BOUND.output,
      usd: perCallUsd,
    },
    totalTokens: perCallTokens * count,
    totalUsd: perCallUsd === null ? null : roundSpent(perCallUsd * count),
    capUsd: perCallUsd === null ? null : cap,
    requirementsAllowed:
      perCallUsd === null
        ? Math.floor(REQUIREMENT_REVIEW_CAP.unpricedTokens / perCallTokens)
        : Math.floor((cap + 1e-9) / perCallUsd),
  }
}
