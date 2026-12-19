import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import { judgeRequirement, RequirementVerdictError } from '@coreloom-uml/llm'
import { DateTime } from 'luxon'
import CodeMap from '#app/code-maps/models/code-map'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { sourceCommit } from '#app/code-maps/services/code-source'
import { EVAL_PRICES_CHECKED_ON } from '#app/convention-evals/constants/eval-prices'
import { llmFailure, userLanguageModel } from '#app/llm/services/language-models'
import { SUBSCRIPTION_NOT_FOUND } from '#app/llm-connections/constants/llm-connections'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'
import { RequirementLinkState } from '#app/requirement-verdicts/constants/requirement-code-links'
import {
  REQUIREMENT_REVIEW_CAP,
  REQUIREMENT_REVIEW_LIMITS,
  RequirementReviewRefusal,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementCodeLink from '#app/requirement-verdicts/models/requirement-code-link'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import RequirementVerdict from '#app/requirement-verdicts/models/requirement-verdict'
import { readLinkableMap } from '#app/requirement-verdicts/services/linkable-nodes'
import {
  acquireReview,
  releaseReview,
} from '#app/requirement-verdicts/services/requirement-review-lock'
import {
  killReviewSandbox,
  openReviewSandbox,
  resumeReviewSandbox,
} from '#app/requirement-verdicts/services/requirement-review-session'
import {
  endOpenReviews,
  endReview,
  findOwnedReview,
  judgeableRequirementIds,
  REQUIREMENT_REVIEW_NOT_FOUND,
  reviewMapIsCurrent,
  serializeReview,
} from '#app/requirement-verdicts/services/requirement-reviews'
import {
  findOwnedVerdict,
  REQUIREMENT_VERDICT_NOT_FOUND,
  readableNodes,
  readForVerdict,
  recordFailedCall,
  serializeVerdict,
  storeVerdict,
} from '#app/requirement-verdicts/services/requirement-verdicts'
import {
  REQUIREMENT_VERDICTS_NOT_FOUND,
  requirementVerdictsEnabled,
} from '#app/requirement-verdicts/services/requirement-verdicts-flag'
import {
  capReached,
  reviewEstimate,
  reviewPrice,
  roundSpent,
} from '#app/requirement-verdicts/services/review-cost'
import {
  createReviewInput,
  judgeRequirementInput,
  reviewEstimateInput,
  updateVerdictInput,
} from '#app/requirement-verdicts/validators/requirement-reviews-input'
import type {
  RequirementReviewEstimateOutput,
  RequirementVerdictJudgedOutput,
  RequirementVerdictsOutput,
} from '#app/requirement-verdicts/validators/requirement-reviews-output'
import Requirement from '#app/requirements/models/requirement'
import { REQUIREMENT_NOT_FOUND } from '#app/requirements/services/requirement-writes'

const refusal = (code: RequirementReviewRefusal, message: string) => ({
  error: { message, code },
})

const NO_MAP = refusal(RequirementReviewRefusal.NoMap, 'The project has no ready code map')
const UNAVAILABLE = refusal(
  RequirementReviewRefusal.Unavailable,
  'The repository could not be read in a sandbox at the map’s commit',
)
const SANDBOX_GONE = refusal(
  RequirementReviewRefusal.SandboxGone,
  'The sandbox of this review is gone: reopen it',
)
const BUSY = refusal(RequirementReviewRefusal.Busy, 'Another verdict of this review is running')
const CAP_REACHED = refusal(
  RequirementReviewRefusal.CapReached,
  'The next verdict could pass the cap of this review',
)
const REVIEW_FULL = refusal(
  RequirementReviewRefusal.ReviewFull,
  'This review made as many verdicts as it may: start another one',
)
const ENDED = refusal(RequirementReviewRefusal.Ended, 'This review is ended')
const MAP_GONE = refusal(RequirementReviewRefusal.MapGone, 'The map this review reads was deleted')
const NO_LINKS = refusal(
  RequirementReviewRefusal.NoLinks,
  'This requirement has no confirmed link to the code of this review’s map',
)
const NOTHING_READ = refusal(
  RequirementReviewRefusal.NothingRead,
  'No file of the code linked to this requirement could be read at the commit',
)

/**
 * Requirement review sessions and verdicts: one sandbox per session holding the map's commit, cut
 * off every network, and one call of the owner's model per requirement, from the browser so that
 * each fits in what the proxy allows one request. Behind `requirement-verdicts`, `design-records`
 * and `code-maps` (404 while any is off), session only, owner-scoped (404). A session spends at
 * most its cap, kept in its row. Logs hold ids, counts, the verdict, tokens, cost, durations and
 * failure reasons: never a path, a code key, a comment, a requirement, a prompt or source.
 */
export default class RequirementReviewsController {
  /**
   * `GET /projects/:id/requirement-reviews/estimate?kind=&model=`: the requirements a session can
   * judge and the most it may cost, before anything is launched. No model call.
   */
  async estimate({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const { kind, model } = await request.validateUsing(reviewEstimateInput)
    const latest = await latestReadyCodeMap(project.id)
    const requirementIds = (await judgeableRequirementIds(project.id)).slice(
      0,
      REQUIREMENT_REVIEW_LIMITS.requirementsPerReview,
    )
    const estimate = reviewEstimate(requirementIds.length, kind, model)
    const answer: RequirementReviewEstimateOutput = {
      codeMapId: latest?.id ?? null,
      requirementIds,
      ...estimate,
      defaultCapUsd: estimate.priced ? REQUIREMENT_REVIEW_CAP.defaultUsd : null,
      capTokens: estimate.priced ? null : REQUIREMENT_REVIEW_CAP.unpricedTokens,
      minCapUsd: REQUIREMENT_REVIEW_CAP.minUsd,
      maxCapUsd: REQUIREMENT_REVIEW_CAP.maxUsd,
      pricesCheckedOn: EVAL_PRICES_CHECKED_ON,
    }
    return response.ok(answer)
  }

  /**
   * `POST /projects/:id/requirement-reviews`: opens a session on the project's newest ready map:
   * the one request that clones (the commit, in a new sandbox, the token to that fetch alone),
   * then cuts the sandbox off every network. Ends the project's sessions still open. 409 without
   * a map, a GitHub repository or a commit; 503 when the sandbox could not be opened.
   */
  async store({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const { provider, capUsd } = await request.validateUsing(createReviewInput)
    const latest = await latestReadyCodeMap(project.id)
    if (!latest) return response.conflict(NO_MAP)
    const target = sourceCommit(latest)
    if (typeof target === 'string') {
      return response.conflict(refusal(target, 'The map names no GitHub repository and commit'))
    }
    // The provider must be usable before anything is cloned; no model is called here.
    const built = await userLanguageModel(provider, user)
    if ('problem' in built)
      return response.unprocessableEntity({ error: { message: built.problem } })
    if ('notFound' in built) return response.notFound(SUBSCRIPTION_NOT_FOUND)
    if ('reason' in built) return response.badGateway(llmFailure(built.reason))

    const started = performance.now()
    const sandboxId = await openReviewSandbox(target, user)
    if (sandboxId === 'unavailable') {
      logger.warn(
        { projectId: project.id, codeMapId: latest.id, durationMs: elapsed(started) },
        'requirement review not opened',
      )
      return response.serviceUnavailable(UNAVAILABLE)
    }
    await endOpenReviews(project.id)
    const priced = reviewPrice(provider.kind, provider.model) !== null
    const review = await RequirementReview.create({
      projectId: project.id,
      userId: project.userId,
      codeMapId: latest.id,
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
    })
    logger.info(
      {
        reviewId: review.id,
        codeMapId: latest.id,
        kind: provider.kind,
        durationMs: elapsed(started),
      },
      'requirement review opened',
    )
    return response.created({ review: serializeReview(review) })
  }

  /**
   * `POST /projects/:id/requirement-reviews/:reviewId/sandbox`: a new sandbox for a session whose
   * sandbox is gone, cloned and cut off the same way. 409 for an ended session or one whose map
   * was deleted; 503 when the sandbox could not be opened.
   */
  async reopen({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const review = await findOwnedReview(params.reviewId, user)
    if (!review || review.projectId !== Number(params.id)) {
      return response.notFound(REQUIREMENT_REVIEW_NOT_FOUND)
    }
    if (review.endedAt) return response.conflict(ENDED)
    const codeMap = review.codeMapId ? await CodeMap.find(review.codeMapId) : null
    if (!codeMap) return response.conflict(MAP_GONE)
    const target = sourceCommit(codeMap)
    if (typeof target === 'string') return response.conflict(MAP_GONE)

    await killReviewSandbox(review)
    const sandboxId = await openReviewSandbox(target, user)
    if (sandboxId === 'unavailable') return response.serviceUnavailable(UNAVAILABLE)
    review.merge({ sandboxId, sandboxUsedAt: DateTime.now() })
    await review.save()
    logger.info({ reviewId: review.id }, 'requirement review reopened')
    return response.ok({ review: serializeReview(review) })
  }

  /** `GET /requirement-reviews/:id`: what the session spent, its cap, whether it holds a sandbox. */
  async show({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const review = await findOwnedReview(params.id, user)
    if (!review) return response.notFound(REQUIREMENT_REVIEW_NOT_FOUND)
    return response.ok({ review: serializeReview(review) })
  }

  /** `DELETE /requirement-reviews/:id`: ends the session and kills its sandbox. */
  async destroy({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const review = await findOwnedReview(params.id, user)
    if (!review) return response.notFound(REQUIREMENT_REVIEW_NOT_FOUND)
    await endReview(review)
    return response.noContent()
  }

  /**
   * `POST /requirement-reviews/:id/verdicts`: one verdict, one call of the owner's model. One at a
   * time per session (409 `busy`). The cap is checked before anything costly (409 `cap_reached`:
   * no model is called, nothing is read); then the session's sandbox is resumed and cut off the
   * network again (409 `sandbox_gone` when it is gone), the files of the requirement's confirmed
   * nodes are read with `READ_FILE` only, the model judges them, and the call is counted and the
   * verdict stored in one transaction. A provider failure answers 502 `{ reason }`, its prompt
   * still counted against the cap.
   */
  async judge({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const found = await findOwnedReview(params.id, user)
    if (!found) return response.notFound(REQUIREMENT_REVIEW_NOT_FOUND)
    if (found.endedAt) return response.conflict(ENDED)
    const { requirementId, locale } = await request.validateUsing(judgeRequirementInput)
    const requirement = await Requirement.find(requirementId)
    if (!requirement || requirement.projectId !== found.projectId) {
      return response.notFound(REQUIREMENT_NOT_FOUND)
    }

    const holder = await acquireReview(found.id)
    if (!holder) return response.conflict(BUSY)
    const started = performance.now()
    const log = { reviewId: found.id, requirementId: requirement.id }
    try {
      // Read again under the slot: what the last verdict spent counts.
      const review = await RequirementReview.findOrFail(found.id)
      if (review.endedAt) return response.conflict(ENDED)
      if (capReached(review)) {
        logger.info({ ...log, reason: RequirementReviewRefusal.CapReached }, 'verdict refused')
        return response.conflict(CAP_REACHED)
      }
      if (review.calls >= REQUIREMENT_REVIEW_LIMITS.requirementsPerReview) {
        return response.conflict(REVIEW_FULL)
      }

      const provider = { kind: review.providerKind, model: review.providerModel }
      const built = await userLanguageModel(
        provider as Parameters<typeof userLanguageModel>[0],
        user,
      )
      if ('problem' in built)
        return response.unprocessableEntity({ error: { message: built.problem } })
      if ('notFound' in built) return response.notFound(SUBSCRIPTION_NOT_FOUND)
      if ('reason' in built) {
        logger.warn({ ...log, reason: built.reason }, 'verdict failed')
        return response.badGateway(llmFailure(built.reason))
      }

      const codeMap = review.codeMapId ? await CodeMap.find(review.codeMapId) : null
      const read = codeMap ? await readLinkableMap(codeMap) : 'no_graph'
      if (read === 'no_graph') return response.conflict(MAP_GONE)
      const links = await RequirementCodeLink.query()
        .where('requirementId', requirement.id)
        .where('state', RequirementLinkState.Confirmed)
        .orderBy('id', 'asc')
      const linked = links.flatMap((link) => {
        const node = read.nodes.get(link.codeKey)
        return node ? [{ key: link.codeKey, node }] : []
      })
      if (linked.length === 0) return response.conflict(NO_LINKS)
      const readable = readableNodes(linked)
      if (readable.length === 0) return response.unprocessableEntity(NOTHING_READ)

      const sandbox = await resumeReviewSandbox(review)
      if (!sandbox) return response.conflict(SANDBOX_GONE)
      const reading = await readForVerdict(sandbox, readable, read.map)
      if (reading === 'gone') {
        await killReviewSandbox(review)
        return response.conflict(SANDBOX_GONE)
      }
      await sandbox.rest(REQUIREMENT_REVIEW_LIMITS.idleMs)
      review.merge({ sandboxUsedAt: DateTime.now() })
      await review.save()
      const paths = new Set(readable.map(({ node }) => node.path))
      const files = { read: reading.excerpts.length, omitted: paths.size - reading.excerpts.length }
      if (reading.excerpts.length === 0) return response.unprocessableEntity(NOTHING_READ)

      const called = performance.now()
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
            locale: locale ?? 'en',
          },
          { maxOutputTokens: REQUIREMENT_REVIEW_LIMITS.outputTokens },
        )
        const stored = await storeVerdict(
          review,
          requirement,
          result,
          reading.readNodes,
          await reviewMapIsCurrent(review),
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
            callMs: elapsed(called),
            durationMs: elapsed(started),
          },
          'requirement verdict',
        )
        const answer: RequirementVerdictJudgedOutput = {
          verdict: serializeVerdict(stored.verdict),
          review: serializeReview(stored.review),
          dropped: result.dropped,
          files,
        }
        return response.ok(answer)
      } catch (error) {
        if (!(error instanceof RequirementVerdictError)) throw error
        const counted = await recordFailedCall(review, error.usage)
        logger.warn(
          {
            ...log,
            kind: provider.kind,
            reason: error.reason,
            inputTokens: error.usage.input,
            spentUsd: roundSpent(counted.spentUsd),
            callMs: elapsed(called),
          },
          'verdict failed',
        )
        return response.badGateway(llmFailure(error.reason))
      }
    } finally {
      await releaseReview(found.id, holder)
    }
  }

  /**
   * `GET /projects/:id/requirement-verdicts`: the current verdict of each requirement, with
   * whether it is stale and its evidence as pointers with GitHub links at its commit.
   */
  async verdicts({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const rows = await RequirementVerdict.query()
      .where('projectId', project.id)
      .orderBy('requirementId', 'asc')
    const answer: RequirementVerdictsOutput = { verdicts: rows.map(serializeVerdict) }
    return response.ok(answer)
  }

  /** `PATCH /requirement-verdicts/:id`: the owner's resolution (open, done, dismissed). */
  async resolve({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const verdict = await findOwnedVerdict(params.id, user)
    if (!verdict) return response.notFound(REQUIREMENT_VERDICT_NOT_FOUND)
    const { resolution } = await request.validateUsing(updateVerdictInput)
    verdict.merge({ resolution })
    await verdict.save()
    return response.ok({ verdict: serializeVerdict(verdict) })
  }
}

const elapsed = (since: number) => Math.round(performance.now() - since)
