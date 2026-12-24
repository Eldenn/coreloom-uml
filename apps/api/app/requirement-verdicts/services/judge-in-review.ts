import logger from '@adonisjs/core/services/logger'
import { judgeRequirement, RequirementVerdictError } from '@coreloom-uml/llm'
import CodeMap from '#app/code-maps/models/code-map'
import { RequirementLinkState } from '#app/requirement-verdicts/constants/requirement-code-links'
import {
  REQUIREMENT_REVIEW_LIMITS,
  RequirementReviewRefusal,
  VERDICT_PROMPT_BOUNDS,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementCodeLink from '#app/requirement-verdicts/models/requirement-code-link'
import type RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import type RequirementVerdict from '#app/requirement-verdicts/models/requirement-verdict'
import { readLinkableMap } from '#app/requirement-verdicts/services/linkable-nodes'
import { readInReviewSandbox } from '#app/requirement-verdicts/services/requirement-review-session'
import {
  newestMapFor,
  readableNodes,
  readForVerdict,
  storeVerdict,
} from '#app/requirement-verdicts/services/requirement-verdicts'
import {
  type CallRefusal,
  callTimeLeft,
  type ProviderOutcome,
  runReviewCall,
} from '#app/requirement-verdicts/services/review-call'
import { roundSpent, VERDICT_CALL } from '#app/requirement-verdicts/services/review-cost'
import { settleCall } from '#app/requirement-verdicts/services/review-spend'
import type Requirement from '#app/requirements/models/requirement'
import type User from '#app/users/models/user'

/*
 * One verdict, from the call's start to the stored row, as a discriminated union the run's
 * job (`JudgeRequirementsJob`) turns into what the run does next. The order is the contract
 * (`runReviewCall`): the provider and the session's state, the session's slot, then the cap
 * reserved in the database before anything costly; the map and the links, the sandbox (resumed,
 * cut off again) and the files read with `READ_FILE` only (`readInReviewSandbox`); then the call,
 * within what is left of the request's deadline, and the reservation settled with the verdict in
 * one transaction. A refusal after the reservation and before the call gives it back. Logs hold
 * ids, counts, the verdict, tokens, cost, durations and reasons only: never a path, a code key, a
 * comment, a requirement or source.
 */

/** Why a verdict was not judged, before any call, besides the reservation's own refusals. */
export type VerdictRefusal =
  | CallRefusal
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
  | ProviderOutcome

const elapsed = (since: number) => Math.round(performance.now() - since)

/**
 * Judges `requirement` in `review` for `user`, with the run's `provider` (it must be the
 * session's), started at `startedAt` (`performance.now()` when the job asks for it).
 */
export async function judgeInReview(input: {
  review: RequirementReview
  requirement: Requirement
  provider: { kind: string; model: string }
  locale: 'en' | 'fr'
  user: User
  startedAt: number
}): Promise<VerdictOutcome> {
  const { requirement, startedAt } = input
  const log = { reviewId: input.review.id, requirementId: requirement.id }
  return runReviewCall<VerdictOutcome, VerdictRefusal>(
    {
      review: input.review,
      provider: input.provider,
      user: input.user,
      call: VERDICT_CALL,
      event: 'verdict',
      log,
    },
    async ({ review, model, provider, refuse, calling }) => {
      const codeMap = review.codeMapId ? await CodeMap.find(review.codeMapId) : null
      const read = codeMap ? await readLinkableMap(codeMap) : 'no_graph'
      if (read === 'no_graph') return refuse(RequirementReviewRefusal.MapGone)
      const links = await RequirementCodeLink.query()
        .where('requirementId', requirement.id)
        .where('state', RequirementLinkState.Confirmed)
        .orderBy('id', 'asc')
      const linked = links.flatMap((link) => {
        const node = read.nodes.get(link.codeKey)
        return node ? [{ key: link.codeKey, node }] : []
      })
      if (linked.length === 0) return refuse(RequirementReviewRefusal.NoLinks)
      const readable = readableNodes(linked)
      if (readable.length === 0) return refuse(RequirementReviewRefusal.NothingRead)

      // The newest map's hashes (only when it is not the session's) beside the reads, before the
      // call: nothing heavy is left for after it.
      const outcome = await readInReviewSandbox(review, async (sandbox) => {
        const [reading, newest] = await Promise.all([
          readForVerdict(sandbox, readable, read.map),
          newestMapFor(review),
        ])
        return reading === 'gone' ? 'gone' : { reading, newest }
      })
      if (outcome === 'sandbox_gone') return refuse(RequirementReviewRefusal.SandboxGone)
      const { reading, newest } = outcome
      const paths = new Set(readable.map(({ node }) => node.path))
      const files = {
        read: reading.excerpts.length,
        omitted: Math.max(0, paths.size - reading.excerpts.length),
      }
      if (reading.excerpts.length === 0) return refuse(RequirementReviewRefusal.NothingRead)

      const callMs = callTimeLeft(startedAt)
      if (callMs === null) return refuse(RequirementReviewRefusal.OutOfTime)
      calling()
      const callStarted = performance.now()
      try {
        const result = await judgeRequirement(
          model,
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
        const stored = await storeVerdict(
          review,
          {
            id: requirement.id,
            projectId: requirement.projectId,
            userId: requirement.userId,
            statement: requirement.statement,
            measure: requirement.measure,
            confirmedKeys: links.map((link) => link.codeKey),
          },
          result,
          reading.readNodes,
          newest,
        )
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
        const counted = await settleCall(review.id, error.usage, VERDICT_CALL)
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
    },
  )
}
