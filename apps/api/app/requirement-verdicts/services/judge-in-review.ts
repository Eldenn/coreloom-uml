import logger from '@adonisjs/core/services/logger'
import { judgeRequirement, type LlmFailureReason, RequirementVerdictError } from '@coreloom-uml/llm'
import { DateTime } from 'luxon'
import CodeMap from '#app/code-maps/models/code-map'
import { PROVIDER_KINDS, type ProviderKind } from '#app/llm/constants/llm'
import { userLanguageModel } from '#app/llm/services/language-models'
import { RequirementLinkState } from '#app/requirement-verdicts/constants/requirement-code-links'
import {
  REQUIREMENT_REVIEW_LIMITS,
  RequirementReviewRefusal,
  VERDICT_PROMPT_BOUNDS,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementCodeLink from '#app/requirement-verdicts/models/requirement-code-link'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import type RequirementVerdict from '#app/requirement-verdicts/models/requirement-verdict'
import { readLinkableMap } from '#app/requirement-verdicts/services/linkable-nodes'
import {
  acquireReview,
  releaseReview,
} from '#app/requirement-verdicts/services/requirement-review-lock'
import {
  killReviewSandbox,
  resumeReviewSandbox,
} from '#app/requirement-verdicts/services/requirement-review-session'
import {
  newestMapFor,
  readableNodes,
  readForVerdict,
  storeVerdict,
} from '#app/requirement-verdicts/services/requirement-verdicts'
import { roundSpent } from '#app/requirement-verdicts/services/review-cost'
import {
  releaseCall,
  reserveCall,
  reviewExpired,
  settleCall,
} from '#app/requirement-verdicts/services/review-spend'
import type Requirement from '#app/requirements/models/requirement'
import type User from '#app/users/models/user'

/*
 * One verdict, from the request's start to the stored row, as a discriminated union the
 * controller turns into a response. The order is the contract: the provider and the session's
 * state, the session's slot, then the cap reserved in the database (`reserveCall`) before
 * anything costly; the map and the links, the sandbox (resumed, cut off again) and the files
 * read with `READ_FILE` only; then the call, within what is left of the request's deadline, and
 * the reservation settled with the verdict in one transaction. A refusal after the reservation
 * and before the call gives it back. Logs hold ids, counts, the verdict, tokens, cost, durations
 * and reasons only: never a path, a code key, a comment, a requirement or source.
 */

/** Why a verdict was not judged, before any call, besides the reservation's own refusals. */
export type VerdictRefusal =
  | typeof RequirementReviewRefusal.Ended
  | typeof RequirementReviewRefusal.Expired
  | typeof RequirementReviewRefusal.ProviderChanged
  | typeof RequirementReviewRefusal.Busy
  | typeof RequirementReviewRefusal.CapReached
  | typeof RequirementReviewRefusal.ReviewFull
  | typeof RequirementReviewRefusal.MapGone
  | typeof RequirementReviewRefusal.NoLinks
  | typeof RequirementReviewRefusal.NothingRead
  | typeof RequirementReviewRefusal.SandboxGone
  | typeof RequirementReviewRefusal.OutOfTime

export type VerdictOutcome =
  | {
      kind: 'judged'
      verdict: RequirementVerdict
      review: RequirementReview
      dropped: { evidence: number; sentences: number }
      files: { read: number; omitted: number }
    }
  | { kind: 'refused'; refusal: VerdictRefusal }
  /** The provider cannot be used as configured (`problem`) or its subscription is gone. */
  | { kind: 'provider_problem'; problem: string }
  | { kind: 'provider_not_found' }
  /** The provider failed: the call (or building the model) answered this reason. */
  | { kind: 'provider_failed'; reason: LlmFailureReason }

/** The session's provider, parsed with the provider kinds' schema (never cast). */
function sessionProvider(review: RequirementReview): { kind: ProviderKind; model: string } | null {
  const kind = PROVIDER_KINDS.find((known) => known === review.providerKind)
  return kind ? { kind, model: review.providerModel } : null
}

const elapsed = (since: number) => Math.round(performance.now() - since)

/**
 * Judges `requirement` in `review` for `user`, with `provider` as the browser sent it (it must be
 * the session's), started at `startedAt` (`performance.now()` at the request's start).
 */
export async function judgeInReview(input: {
  review: RequirementReview
  requirement: Requirement
  provider: { kind: string; model: string }
  locale: 'en' | 'fr'
  user: User
  startedAt: number
}): Promise<VerdictOutcome> {
  const { requirement, user, startedAt } = input
  const found = input.review
  const log = { reviewId: found.id, requirementId: requirement.id }
  const refused = (refusal: VerdictRefusal): VerdictOutcome => {
    logger.info({ ...log, reason: refusal }, 'verdict refused')
    return { kind: 'refused', refusal }
  }
  if (found.endedAt) return refused(RequirementReviewRefusal.Ended)
  if (reviewExpired(found)) return refused(RequirementReviewRefusal.Expired)
  const provider = sessionProvider(found)
  if (
    !provider ||
    input.provider.kind !== found.providerKind ||
    input.provider.model !== found.providerModel
  ) {
    return refused(RequirementReviewRefusal.ProviderChanged)
  }

  const slot = await acquireReview(found.id)
  if (!slot) return refused(RequirementReviewRefusal.Busy)
  try {
    const reserved = await reserveCall(found.id)
    if ('refused' in reserved) return refused(reserved.refused)
    const review = reserved.review
    // Until the call starts, any way out gives the reservation back.
    let called = false
    try {
      const built = await userLanguageModel(provider, user)
      if ('problem' in built) return { kind: 'provider_problem', problem: built.problem }
      if ('notFound' in built) return { kind: 'provider_not_found' }
      if ('reason' in built) {
        logger.warn({ ...log, reason: built.reason }, 'verdict failed')
        return { kind: 'provider_failed', reason: built.reason }
      }

      const codeMap = review.codeMapId ? await CodeMap.find(review.codeMapId) : null
      const read = codeMap ? await readLinkableMap(codeMap) : 'no_graph'
      if (read === 'no_graph') return refused(RequirementReviewRefusal.MapGone)
      const links = await RequirementCodeLink.query()
        .where('requirementId', requirement.id)
        .where('state', RequirementLinkState.Confirmed)
        .orderBy('id', 'asc')
      const linked = links.flatMap((link) => {
        const node = read.nodes.get(link.codeKey)
        return node ? [{ key: link.codeKey, node }] : []
      })
      if (linked.length === 0) return refused(RequirementReviewRefusal.NoLinks)
      const readable = readableNodes(linked)
      if (readable.length === 0) return refused(RequirementReviewRefusal.NothingRead)

      // Marked used before the resume, so the sweep never kills a sandbox a verdict is waking.
      await RequirementReview.query()
        .where('id', review.id)
        .update({ sandboxUsedAt: new Date(), updatedAt: new Date() })
      review.sandboxUsedAt = DateTime.now()
      const sandbox = await resumeReviewSandbox(review)
      if (!sandbox) return refused(RequirementReviewRefusal.SandboxGone)
      // The newest map's hashes (only when it is not the session's) beside the reads, before the
      // call: nothing heavy is left for after it.
      const [reading, newest] = await Promise.all([
        readForVerdict(sandbox, readable, read.map),
        newestMapFor(review),
      ])
      if (reading === 'gone') {
        await killReviewSandbox(review)
        return refused(RequirementReviewRefusal.SandboxGone)
      }
      // Killed rather than left paused when E2B refuses the delay: then forgotten at once.
      if ((await sandbox.rest(REQUIREMENT_REVIEW_LIMITS.idleMs, 'kill')) === 'killed') {
        await killReviewSandbox(review)
      }
      const paths = new Set(readable.map(({ node }) => node.path))
      const files = {
        read: reading.excerpts.length,
        omitted: Math.max(0, paths.size - reading.excerpts.length),
      }
      if (reading.excerpts.length === 0) return refused(RequirementReviewRefusal.NothingRead)

      // What is left of the deadline, keeping `postCallMs` for the writes after the call.
      const callMs =
        REQUIREMENT_REVIEW_LIMITS.deadlineMs -
        elapsed(startedAt) -
        REQUIREMENT_REVIEW_LIMITS.postCallMs
      if (callMs < REQUIREMENT_REVIEW_LIMITS.minCallMs) {
        return refused(RequirementReviewRefusal.OutOfTime)
      }
      called = true
      const callStarted = performance.now()
      try {
        const result = await judgeRequirement(
          built.model,
          {
            requirement: {
              statement: requirement.statement,
              measure: requirement.measure,
              category: requirement.category,
              priority: requirement.priority,
            },
            excerpts: reading.excerpts,
            locale: input.locale,
            bounds: VERDICT_PROMPT_BOUNDS,
          },
          { timeoutMs: callMs, maxOutputTokens: REQUIREMENT_REVIEW_LIMITS.outputTokens },
        )
        const stored = await storeVerdict(review, requirement, result, reading.readNodes, newest)
        logger.info(
          {
            ...log,
            kind: provider.kind,
            model: provider.model,
            verdict: result.verdict,
            files: files.read,
            omittedFiles: files.omitted,
            evidence: result.evidence.length,
            droppedEvidence: result.dropped.evidence,
            removedSentences: result.dropped.sentences,
            inputTokens: result.usage.input,
            outputTokens: result.usage.output,
            spentUsd: roundSpent(stored.review.spentUsd),
            callMs: elapsed(callStarted),
            durationMs: elapsed(startedAt),
          },
          'requirement verdict',
        )
        return {
          kind: 'judged',
          verdict: stored.verdict,
          review: stored.review,
          dropped: result.dropped,
          files,
        }
      } catch (error) {
        if (!(error instanceof RequirementVerdictError)) throw error
        const counted = await settleCall(review.id, error.usage)
        logger.warn(
          {
            ...log,
            kind: provider.kind,
            reason: error.reason,
            inputTokens: error.usage.input,
            outputTokens: error.usage.output,
            spentUsd: roundSpent(counted.spentUsd),
            callMs: elapsed(callStarted),
          },
          'verdict failed',
        )
        return { kind: 'provider_failed', reason: error.reason }
      }
    } finally {
      if (!called) await releaseCall(review.id)
    }
  } finally {
    await releaseReview(found.id, slot)
  }
}
