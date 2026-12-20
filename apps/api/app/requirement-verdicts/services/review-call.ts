import logger from '@adonisjs/core/services/logger'
import type { CodingTrialUsage, LlmFailureReason } from '@coreloom-uml/llm'
import { PROVIDER_KINDS, type ProviderKind } from '#app/llm/constants/llm'
import { userLanguageModel } from '#app/llm/services/language-models'
import {
  REQUIREMENT_REVIEW_LIMITS,
  RequirementReviewRefusal,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import type RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import {
  acquireReview,
  releaseReview,
} from '#app/requirement-verdicts/services/requirement-review-lock'
import {
  releaseCall,
  reserveCall,
  reviewExpired,
} from '#app/requirement-verdicts/services/review-spend'
import type User from '#app/users/models/user'

/*
 * One call of the owner's model in a review session (a verdict, a module's rule pass), from the
 * request's start to the call, in the order every such call keeps: the session's state and the
 * provider (the session's, never another), the session's one Redis slot (a verdict and a rule
 * pass never run at once in one session), then the bound of that kind of call reserved in the
 * session's row (`reserveCall`) before anything costly, then the model built. What follows (the
 * sandbox, the reads, the call itself, the settlement) is the caller's `run`, which says when the
 * call starts (`calling`): until then, any way out gives the reservation back. Refusals are
 * logged with ids and the reason only.
 */

/** Why a call was refused before `run`: the session's state, the provider, the slot, the cap. */
export type CallRefusal =
  | typeof RequirementReviewRefusal.Ended
  | typeof RequirementReviewRefusal.Expired
  | typeof RequirementReviewRefusal.ProviderChanged
  | typeof RequirementReviewRefusal.Busy
  | typeof RequirementReviewRefusal.CapReached
  | typeof RequirementReviewRefusal.ReviewFull

export type Refused<R> = { kind: 'refused'; refusal: R }

/** The provider cannot be used as configured, its subscription is gone, or it failed. */
export type ProviderOutcome =
  /** The provider cannot be used as configured (`problem`) or its subscription is gone. */
  | { kind: 'provider_problem'; problem: string }
  | { kind: 'provider_not_found' }
  /** The provider failed: the call (or building the model) answered this reason. */
  | { kind: 'provider_failed'; reason: LlmFailureReason }

type BuiltModel = Extract<Awaited<ReturnType<typeof userLanguageModel>>, { model: unknown }>

export type ReviewCallContext<R> = {
  /** The session as reserved (its row as it was written). */
  review: RequirementReview
  model: BuiltModel['model']
  provider: { kind: ProviderKind; model: string }
  /** Logs a refusal with ids and the reason, and answers it. */
  refuse: (refusal: R) => Refused<R>
  /** Says the call starts: the reservation is no longer given back, it is settled. */
  calling: () => void
}

/** The session's provider, parsed with the provider kinds' schema (never cast). */
function sessionProvider(review: RequirementReview): { kind: ProviderKind; model: string } | null {
  const kind = PROVIDER_KINDS.find((known) => known === review.providerKind)
  return kind ? { kind, model: review.providerModel } : null
}

/**
 * Runs one call of `review`'s provider for `user`, with `provider` as the browser sent it (it must
 * be the session's) and `bound` the most this kind of call may use. `event` names the log lines
 * (`<event> refused`, `<event> failed`); `log` holds ids only.
 */
export async function runReviewCall<T, R extends RequirementReviewRefusal>(
  input: {
    review: RequirementReview
    provider: { kind: string; model: string }
    user: User
    bound: CodingTrialUsage
    event: string
    log: Record<string, number>
  },
  run: (context: ReviewCallContext<R>) => Promise<T | Refused<R> | ProviderOutcome>,
): Promise<T | Refused<R | CallRefusal> | ProviderOutcome> {
  const { review: found, user, bound, event, log } = input
  const refuse = <Q extends R | CallRefusal>(refusal: Q): Refused<Q> => {
    logger.info({ ...log, reason: refusal }, `${event} refused`)
    return { kind: 'refused', refusal }
  }
  if (found.endedAt) return refuse(RequirementReviewRefusal.Ended)
  if (reviewExpired(found)) return refuse(RequirementReviewRefusal.Expired)
  const provider = sessionProvider(found)
  if (
    !provider ||
    input.provider.kind !== found.providerKind ||
    input.provider.model !== found.providerModel
  ) {
    return refuse(RequirementReviewRefusal.ProviderChanged)
  }

  const slot = await acquireReview(found.id)
  if (!slot) return refuse(RequirementReviewRefusal.Busy)
  try {
    const reserved = await reserveCall(found.id, bound)
    if ('refused' in reserved) return refuse(reserved.refused)
    let called = false
    try {
      const built = await userLanguageModel(provider, user)
      if ('problem' in built) return { kind: 'provider_problem', problem: built.problem }
      if ('notFound' in built) return { kind: 'provider_not_found' }
      if ('reason' in built) {
        logger.warn({ ...log, reason: built.reason }, `${event} failed`)
        return { kind: 'provider_failed', reason: built.reason }
      }
      return await run({
        review: reserved.review,
        model: built.model,
        provider,
        refuse: (refusal: R) => refuse(refusal),
        calling: () => {
          called = true
        },
      })
    } finally {
      if (!called) await releaseCall(found.id, bound)
    }
  } finally {
    await releaseReview(found.id, slot)
  }
}

/**
 * What is left of the request's deadline for the model, keeping `postCallMs` for the writes after
 * the call; null when it is less than `minCallMs` (refuse `out_of_time`).
 */
export function callTimeLeft(startedAt: number): number | null {
  const callMs =
    REQUIREMENT_REVIEW_LIMITS.deadlineMs -
    Math.round(performance.now() - startedAt) -
    REQUIREMENT_REVIEW_LIMITS.postCallMs
  return callMs < REQUIREMENT_REVIEW_LIMITS.minCallMs ? null : callMs
}
