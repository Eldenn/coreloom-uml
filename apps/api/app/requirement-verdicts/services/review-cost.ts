import { type CodingTrialUsage, verdictCallBound } from '@coreloom-uml/llm'
import type { EvalPrice } from '#app/convention-evals/constants/eval-prices'
import { costOf, priceOf, totalTokens } from '#app/convention-evals/services/eval-cost'
import type { ProviderKind } from '#app/llm-connections/constants/llm-connections'
import { REQUIREMENT_REVIEW_LIMITS } from '#app/requirement-verdicts/constants/requirement-reviews'
import type RequirementReview from '#app/requirement-verdicts/models/requirement-review'

/*
 * What a requirement review costs, priced as the convention tests price a run (`priceOf`, the
 * dated `EVAL_PRICES`): never looser than the bill. One verdict call is bounded before it starts
 * (`VERDICT_CALL_BOUND`: the source read at most, at fewer characters per token than any
 * tokenizer gives, and the most it may answer), so no call starts when it could pass the cap.
 */

/** The most one verdict call may use. */
export const VERDICT_CALL_BOUND: CodingTrialUsage = verdictCallBound(
  REQUIREMENT_REVIEW_LIMITS.bytesPerRequirement,
  REQUIREMENT_REVIEW_LIMITS.outputTokens,
)

/** The price of the provider, or null for a kind with no price table (capped in tokens). */
export function reviewPrice(kind: string, model: string): EvalPrice | null {
  return priceOf(kind as ProviderKind, model)
}

/** The tokens a session measured so far. */
export function spentUsage(review: RequirementReview): CodingTrialUsage {
  return {
    input: review.inputTokens,
    cachedInput: review.cachedInputTokens,
    cacheWrite: review.cacheWriteTokens,
    output: review.outputTokens,
  }
}

/**
 * Whether the next call could pass the session's cap: what it spent plus `VERDICT_CALL_BOUND`,
 * in US dollars for a priced provider, in tokens for one capped in tokens.
 */
export function capReached(review: RequirementReview): boolean {
  const price = reviewPrice(review.providerKind, review.providerModel)
  if (price && review.capUsd !== null) {
    return review.spentUsd + costOf(VERDICT_CALL_BOUND, price) > review.capUsd
  }
  const cap = review.capTokens ?? 0
  return totalTokens(spentUsage(review)) + totalTokens(VERDICT_CALL_BOUND) > cap
}

/** The cost of `usage` with the session's provider; 0 for a provider with no price table. */
export function usageCost(review: RequirementReview, usage: CodingTrialUsage): number {
  const price = reviewPrice(review.providerKind, review.providerModel)
  return price ? costOf(usage, price) : 0
}

/** The upper bound of a session judging `count` requirements, for the estimate route. */
export function reviewEstimate(count: number, kind: string, model: string) {
  const price = reviewPrice(kind, model)
  const perCall = VERDICT_CALL_BOUND
  return {
    priced: price !== null,
    perRequirement: {
      inputTokens: perCall.input,
      outputTokens: perCall.output,
      usd: price ? costOf(perCall, price) : null,
    },
    totalTokens: totalTokens(perCall) * count,
    totalUsd: price ? costOf(perCall, price) * count : null,
  }
}

/** A session's spending as answered and logged: to the millionth of a dollar, as stored. */
export const roundSpent = (usd: number) => Math.round(usd * 1_000_000) / 1_000_000
