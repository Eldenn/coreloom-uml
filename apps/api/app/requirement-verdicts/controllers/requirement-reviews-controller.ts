import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import { activeReviewRun } from '#app/ai-runs/services/ai-runs'
import CodeMap from '#app/code-maps/models/code-map'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { sourceCommit } from '#app/code-maps/services/code-source'
import { EVAL_PRICES_CHECKED_ON } from '#app/convention-evals/constants/eval-prices'
import { llmFailure, userLanguageModel } from '#app/llm/services/language-models'
import { SUBSCRIPTION_NOT_FOUND } from '#app/llm-connections/constants/llm-connections'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'
import {
  REQUIREMENT_REVIEW_CAP,
  REQUIREMENT_REVIEW_LIMITS,
  RequirementReviewRefusal,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementVerdict from '#app/requirement-verdicts/models/requirement-verdict'
import { judgeInReview } from '#app/requirement-verdicts/services/judge-in-review'
import { readLinkableMap } from '#app/requirement-verdicts/services/linkable-nodes'
import {
  endReview,
  findOwnedReview,
  judgeableRequirements,
  type OpeningRefusal,
  openReview,
  REQUIREMENT_REVIEW_NOT_FOUND,
  reopenReview,
  serializeReview,
} from '#app/requirement-verdicts/services/requirement-reviews'
import {
  findOwnedVerdict,
  REQUIREMENT_VERDICT_NOT_FOUND,
  serializeVerdict,
} from '#app/requirement-verdicts/services/requirement-verdicts'
import {
  REQUIREMENT_VERDICTS_NOT_FOUND,
  requirementVerdictsEnabled,
} from '#app/requirement-verdicts/services/requirement-verdicts-flag'
import { minCapUsd, reviewEstimate } from '#app/requirement-verdicts/services/review-cost'
import { refuseReview } from '#app/requirement-verdicts/services/review-refusals'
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

/**
 * Requirement review sessions and verdicts: one sandbox per session holding the map's commit, cut
 * off every network, and one call of the owner's model per requirement, from the browser so that
 * each fits in what the proxy allows one request. Behind `requirement-verdicts`, `design-records`
 * and `code-maps` (404 while any is off), session only, owner-scoped (404). A session spends at
 * most its cap, kept and reserved in its row. Logs hold ids, counts, the verdict, tokens, cost,
 * durations and failure reasons: never a path, a code key, a comment, a requirement, a prompt or
 * source.
 */
export default class RequirementReviewsController {
  /**
   * `GET /projects/:id/requirement-reviews/estimate?kind=&model=&capUsd=`: the requirements a
   * session can judge and the most it may cost, before anything is launched. No model call.
   */
  async estimate({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const { kind, model, capUsd } = await request.validateUsing(reviewEstimateInput)
    const latest = await latestReadyCodeMap(project.id)
    const read = latest ? await readLinkableMap(latest) : 'no_graph'
    const judgeable =
      read === 'no_graph'
        ? { readable: [], unreadable: [] }
        : await judgeableRequirements(project.id, read.nodes)
    const requirementIds = judgeable.readable.slice(
      0,
      REQUIREMENT_REVIEW_LIMITS.requirementsPerReview,
    )
    const estimate = reviewEstimate(requirementIds.length, kind, model, capUsd)
    const answer: RequirementReviewEstimateOutput = {
      codeMapId: latest?.id ?? null,
      requirementIds,
      unreadableRequirementIds: judgeable.unreadable,
      ...estimate,
      defaultCapUsd: estimate.priced ? REQUIREMENT_REVIEW_CAP.defaultUsd : null,
      capTokens: estimate.priced ? null : REQUIREMENT_REVIEW_CAP.unpricedTokens,
      minCapUsd: minCapUsd(kind, model),
      maxCapUsd: REQUIREMENT_REVIEW_CAP.maxUsd,
      pricesCheckedOn: EVAL_PRICES_CHECKED_ON,
    }
    return response.ok(answer)
  }

  /**
   * `POST /projects/:id/requirement-reviews`: opens a session on the project's newest ready map:
   * the one request that clones (the commit, in a new sandbox, the token to that fetch alone),
   * then cuts the sandbox off every network. Ends the project's session still open. 409 without a
   * map, a GitHub repository or a commit, while a run of the project is queued or running
   * (`run_in_progress`), while another opening of the account runs, or when the
   * account holds `sandboxesPerAccount` sessions with a live sandbox (`too_many_reviews`); 422 for a
   * cap below one call; 503 when the sandbox could not be opened.
   */
  async store({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const { provider, capUsd } = await request.validateUsing(createReviewInput)
    // A run holds the project's one session: opening another would end it under the job.
    if (await activeReviewRun(project.id)) {
      return refuseReview(response, RequirementReviewRefusal.RunInProgress)
    }
    if (capUsd !== undefined && capUsd < minCapUsd(provider.kind, provider.model)) {
      return refuseReview(response, RequirementReviewRefusal.CapBelowCall)
    }
    const latest = await latestReadyCodeMap(project.id)
    if (!latest) return refuseReview(response, RequirementReviewRefusal.NoMap)
    const target = sourceCommit(latest)
    if (typeof target === 'string') return refuseReview(response, target)
    // The provider must be usable before anything is cloned; no model is called here.
    const built = await userLanguageModel(provider, user)
    if ('problem' in built)
      return response.unprocessableEntity({ error: { message: built.problem } })
    if ('notFound' in built) return response.notFound(SUBSCRIPTION_NOT_FOUND)
    if ('reason' in built) return response.badGateway(llmFailure(built.reason))

    const started = performance.now()
    const opened = await openReview(project, latest, target, provider, capUsd, user)
    if ('refused' in opened) {
      logger.warn(
        {
          projectId: project.id,
          codeMapId: latest.id,
          reason: opened.refused,
          durationMs: elapsed(started),
        },
        'requirement review not opened',
      )
      return refuseReview(response, opened.refused)
    }
    logger.info(
      {
        reviewId: opened.review.id,
        codeMapId: latest.id,
        kind: provider.kind,
        durationMs: elapsed(started),
      },
      'requirement review opened',
    )
    return response.created({ review: serializeReview(opened.review) })
  }

  /**
   * `POST /projects/:id/requirement-reviews/:reviewId/sandbox`: a new sandbox for a session whose
   * sandbox is gone, cloned and cut off the same way. 409 while a verdict of the session or an
   * opening of the account runs, for an ended or expired session or one whose map was deleted;
   * 503 when the sandbox could not be opened.
   */
  async reopen({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const review = await findOwnedReview(params.reviewId, user)
    if (!review || review.projectId !== Number(params.id)) {
      return response.notFound(REQUIREMENT_REVIEW_NOT_FOUND)
    }
    if (review.endedAt) return refuseReview(response, RequirementReviewRefusal.Ended)
    const codeMap = review.codeMapId ? await CodeMap.find(review.codeMapId) : null
    const target = codeMap ? sourceCommit(codeMap) : RequirementReviewRefusal.MapGone
    if (typeof target === 'string') return refuseReview(response, RequirementReviewRefusal.MapGone)
    const reopened = await reopenReview(review, target, user)
    if ('refused' in reopened)
      return refuseReview(response, reopened.refused satisfies OpeningRefusal)
    logger.info({ reviewId: review.id }, 'requirement review reopened')
    return response.ok({ review: serializeReview(reopened.review) })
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
   * `POST /requirement-reviews/:id/verdicts`: one verdict, one call of the owner's model
   * (`judgeInReview`). 409 for a state to resolve (`busy`, `cap_reached`, `review_full`, `ended`,
   * `expired`, `provider_changed`, `map_gone`, `no_links`, `sandbox_gone`), 422 `nothing_read`,
   * 503 `out_of_time`, 502 `{ reason }` when the provider failed (the call still counted).
   */
  async judge({ params, request, auth, response }: HttpContext) {
    const startedAt = performance.now()
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const review = await findOwnedReview(params.id, user)
    if (!review) return response.notFound(REQUIREMENT_REVIEW_NOT_FOUND)
    const { requirementId, provider, locale } = await request.validateUsing(judgeRequirementInput)
    const requirement = await Requirement.find(requirementId)
    if (!requirement || requirement.projectId !== review.projectId) {
      return response.notFound(REQUIREMENT_NOT_FOUND)
    }
    const outcome = await judgeInReview({
      review,
      requirement,
      provider,
      locale: locale ?? 'en',
      user,
      startedAt,
    })
    switch (outcome.kind) {
      case 'judged': {
        const answer: RequirementVerdictJudgedOutput = {
          verdict: serializeVerdict(outcome.verdict),
          review: serializeReview(outcome.review),
          dropped: outcome.dropped,
          files: outcome.files,
        }
        return response.ok(answer)
      }
      case 'refused':
        return refuseReview(response, outcome.refusal)
      case 'provider_problem':
        return response.unprocessableEntity({ error: { message: outcome.problem } })
      case 'provider_not_found':
        return response.notFound(SUBSCRIPTION_NOT_FOUND)
      case 'provider_failed':
        return response.badGateway(llmFailure(outcome.reason))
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
