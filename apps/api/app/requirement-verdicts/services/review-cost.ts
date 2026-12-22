import { type CodingTrialUsage, codeRulesCallBound, verdictCallBound } from '@coreloom-uml/llm'
import type { EvalPrice } from '#app/convention-evals/constants/eval-prices'
import { costOf, priceOf, totalTokens } from '#app/convention-evals/services/eval-cost'
import type { ProviderKind } from '#app/llm-connections/constants/llm-connections'
import {
  REQUIREMENT_REVIEW_CAP,
  REQUIREMENT_REVIEW_LIMITS,
  RequirementReviewRefusal,
  RULE_PASS_LIMITS,
  RULE_PASS_PROMPT_BOUNDS,
  RULE_PRIORITY_MEANINGS,
  VERDICT_PROMPT_BOUNDS,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import type RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import { REQUIREMENT_CATEGORY_MEANINGS } from '#app/requirements/constants/requirement'

/*
 * What a requirement review costs, priced as the convention tests price a run (`priceOf`, the
 * dated `EVAL_PRICES`). Each kind of call has a real bound (one token per UTF-8 byte of all it may
 * send, the SDK's margin and the most it may answer): `VERDICT_CALL_BOUND` for a verdict,
 * `RULE_PASS_CALL_BOUND` for a module's rule pass. A session reserves the bound of the call it is
 * about to make before it and settles the measured usage after it (`reserveCall`, `settleCall`),
 * so no call starts when it could pass the cap, even with two requests at once.
 */

/** The most one verdict call may use: a bound, not an estimate. */
export const VERDICT_CALL_BOUND: CodingTrialUsage = verdictCallBound(
  VERDICT_PROMPT_BOUNDS,
  REQUIREMENT_REVIEW_LIMITS.outputTokens,
)

/** What a rule pass is told of categories, priorities and limits: its bound depends on them. */
export const RULE_PASS_MEANINGS = {
  categories: REQUIREMENT_CATEGORY_MEANINGS,
  priorities: RULE_PRIORITY_MEANINGS,
  limits: { rules: RULE_PASS_LIMITS.rules, statementLength: RULE_PASS_LIMITS.statementLength },
} as const

/** The most one rule pass may use: a bound, not an estimate. */
export const RULE_PASS_CALL_BOUND: CodingTrialUsage = codeRulesCallBound(
  RULE_PASS_MEANINGS,
  RULE_PASS_PROMPT_BOUNDS,
  RULE_PASS_LIMITS.outputTokens,
)

/**
 * A kind of call a session makes: its bound, the column of the session that counts it, how many
 * a session makes at most, and the refusal past that. Each kind is counted on its own; the cap is
 * the session's, shared.
 */
export type ReviewCallKind = {
  bound: CodingTrialUsage
  counter: 'calls' | 'rulePasses'
  max: number
  full: typeof RequirementReviewRefusal.ReviewFull | typeof RequirementReviewRefusal.PassesFull
}

/** A verdict: `requirementsPerReview` at most, counted in `calls`, as PR 7 decided. */
export const VERDICT_CALL: ReviewCallKind = {
  bound: VERDICT_CALL_BOUND,
  counter: 'calls',
  max: REQUIREMENT_REVIEW_LIMITS.requirementsPerReview,
  full: RequirementReviewRefusal.ReviewFull,
}

/** A module's rule pass: `modulesPerReview` at most, counted in `rule_passes`. */
export const RULE_PASS_CALL: ReviewCallKind = {
  bound: RULE_PASS_CALL_BOUND,
  counter: 'rulePasses',
  max: RULE_PASS_LIMITS.modulesPerReview,
  full: RequirementReviewRefusal.PassesFull,
}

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
 * Whether the next call, of bound `bound`, could pass the session's cap: what it counted so far
 * plus that bound, in US dollars for a priced provider, in tokens for one capped in tokens.
 */
export function capReached(review: RequirementReview, bound: CodingTrialUsage): boolean {
  const price = reviewPrice(review.providerKind, review.providerModel)
  if (price && review.capUsd !== null) {
    return review.spentUsd + ceilUsd(costOf(bound, price)) > review.capUsd + 1e-9
  }
  const cap = review.capTokens ?? 0
  return totalTokens(spentUsage(review)) + totalTokens(bound) > cap
}

/**
 * What one call of bound `bound` (a verdict's unless given) may cost with this provider, in
 * dollars (null when it has no price table).
 */
export function callBoundUsd(
  kind: string,
  model: string,
  bound: CodingTrialUsage = VERDICT_CALL_BOUND,
): number | null {
  const price = reviewPrice(kind, model)
  return price ? ceilUsd(costOf(bound, price)) : null
}

/**
 * The lowest cap a session of this provider may take: `minUsd`, or one call of bound `bound` (a
 * verdict's unless given) when higher.
 */
export function minCapUsd(
  kind: string,
  model: string,
  bound: CodingTrialUsage = VERDICT_CALL_BOUND,
): number {
  return Math.max(REQUIREMENT_REVIEW_CAP.minUsd, callBoundUsd(kind, model, bound) ?? 0)
}

/**
 * The cap in dollars a run of this provider takes: the one asked, else the default for a priced
 * provider (one with no price table is capped in tokens by its session).
 */
export function runCapUsd(kind: string, model: string, capUsd?: number): number | undefined {
  if (capUsd !== undefined) return capUsd
  return reviewPrice(kind, model) === null ? undefined : REQUIREMENT_REVIEW_CAP.defaultUsd
}

/**
 * The worst case of `count` calls of bound `bound` (verdicts unless given), for the estimate
 * routes: one call's bound, the total, and how many calls `capUsd` (the default when absent; the
 * token cap for a provider with no price table) allows at worst.
 */
export function callsEstimate(
  count: number,
  kind: string,
  model: string,
  capUsd?: number,
  bound: CodingTrialUsage = VERDICT_CALL_BOUND,
) {
  const perCallUsd = callBoundUsd(kind, model, bound)
  const perCallTokens = totalTokens(bound)
  const cap = capUsd ?? REQUIREMENT_REVIEW_CAP.defaultUsd
  return {
    priced: perCallUsd !== null,
    perCall: {
      inputTokens: bound.input,
      outputTokens: bound.output,
      usd: perCallUsd,
    },
    totalTokens: perCallTokens * count,
    totalUsd: perCallUsd === null ? null : roundSpent(perCallUsd * count),
    capUsd: perCallUsd === null ? null : cap,
    callsAllowed:
      perCallUsd === null
        ? Math.floor(REQUIREMENT_REVIEW_CAP.unpricedTokens / perCallTokens)
        : Math.floor((cap + 1e-9) / perCallUsd),
  }
}

/**
 * The worst case of a session judging `count` requirements, for the estimate route: one call's
 * bound, the total, and how many requirements `capUsd` (the default when absent; the token cap
 * for a provider with no price table) allows at worst.
 */
export function reviewEstimate(count: number, kind: string, model: string, capUsd?: number) {
  const { callsAllowed, ...estimate } = callsEstimate(count, kind, model, capUsd)
  return { ...estimate, requirementsAllowed: callsAllowed }
}
