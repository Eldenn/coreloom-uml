import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import { AiRunKind, RUN_NOT_QUEUED } from '#app/ai-runs/constants/ai-runs'
import { serializeRun, startRun } from '#app/ai-runs/services/ai-runs'
import type CodeMap from '#app/code-maps/models/code-map'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { sourceCommit } from '#app/code-maps/services/code-source'
import { EVAL_PRICES_CHECKED_ON } from '#app/convention-evals/constants/eval-prices'
import JudgeRequirementsJob from '#app/jobs/judge-requirements_job'
import { llmFailure, userLanguageModel } from '#app/llm/services/language-models'
import { SUBSCRIPTION_NOT_FOUND } from '#app/llm-connections/constants/llm-connections'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'
import {
  REQUIREMENT_REVIEW_CAP,
  REQUIREMENT_REVIEW_LIMITS,
  RequirementReviewRefusal,
  type VerdictRunScope,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementVerdict from '#app/requirement-verdicts/models/requirement-verdict'
import { readLinkableMap } from '#app/requirement-verdicts/services/linkable-nodes'
import { judgeableRequirements } from '#app/requirement-verdicts/services/requirement-reviews'
import {
  findOwnedVerdict,
  REQUIREMENT_VERDICT_NOT_FOUND,
  serializeVerdict,
} from '#app/requirement-verdicts/services/requirement-verdicts'
import {
  REQUIREMENT_VERDICTS_NOT_FOUND,
  requirementVerdictsEnabled,
} from '#app/requirement-verdicts/services/requirement-verdicts-flag'
import {
  minCapUsd,
  reviewEstimate,
  runCapUsd,
} from '#app/requirement-verdicts/services/review-cost'
import { refuseReview } from '#app/requirement-verdicts/services/review-refusals'
import {
  reviewEstimateInput,
  startVerdictsInput,
  updateVerdictInput,
} from '#app/requirement-verdicts/validators/requirement-reviews-input'
import type {
  RequirementReviewEstimateOutput,
  RequirementVerdictsOutput,
} from '#app/requirement-verdicts/validators/requirement-reviews-output'
import Requirement from '#app/requirements/models/requirement'

/**
 * Requirement verdicts: a run (`JudgeRequirementsJob`, kind `requirement_verdicts`) makes one call
 * of the owner's model per requirement, in the worker, in a review session of its own (one sandbox
 * holding the map's commit, cut off every network; its cap kept and reserved in its row). Here:
 * what a run would judge and cost, the route that queues one, the stored verdicts and the owner's
 * resolution. Behind `requirement-verdicts`, `design-records` and `code-maps` (404 while any is
 * off), session only, owner-scoped (404). No model call in a request. Logs hold ids, counts and
 * reasons: never a path, a code key, a comment, a requirement, a prompt or source.
 */
export default class RequirementReviewsController {
  /**
   * `GET /projects/:id/requirement-reviews/estimate?kind=&model=&capUsd=&scope=`: the requirements
   * a run would judge and the most it may cost, before anything is launched. No model call.
   */
  async estimate({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const { kind, model, capUsd, scope } = await request.validateUsing(reviewEstimateInput)
    const latest = await latestReadyCodeMap(project.id)
    const { requirementIds, unreadable, upToDate } = await judgeable(project.id, latest, scope)
    const estimate = reviewEstimate(requirementIds.length, kind, model, capUsd)
    const answer: RequirementReviewEstimateOutput = {
      codeMapId: latest?.id ?? null,
      requirementIds,
      upToDate,
      unreadableRequirementIds: unreadable,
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
   * `POST /projects/:id/verdict-runs`: queues a run on the requirements named (those the estimate
   * counts for the same `scope` when none is), with the provider the browser keeps and the run's
   * cap. Nothing is cloned and no model is called here: the job does both. 422 for an id that is not a requirement of the
   * project, a cap below one call or a provider that cannot be used; 409 without a ready map, a
   * GitHub repository or a commit, with nothing to judge (`nothing_to_judge`), and while a run of
   * the project is queued or running (`run_in_progress`); 503 when the job could not be queued.
   */
  async start({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const { requirementIds, scope, provider, capUsd, locale } =
      await request.validateUsing(startVerdictsInput)
    // The cap the run takes: the one asked, else the default, which may be below one call too.
    const cap = runCapUsd(provider.kind, provider.model, capUsd)
    if (cap !== undefined && cap < minCapUsd(provider.kind, provider.model)) {
      return refuseReview(response, RequirementReviewRefusal.CapBelowCall)
    }
    const latest = await latestReadyCodeMap(project.id)
    if (!latest) return refuseReview(response, RequirementReviewRefusal.NoMap)
    const target = sourceCommit(latest)
    if (typeof target === 'string') return refuseReview(response, target)
    const ids = requirementIds ?? (await judgeable(project.id, latest, scope)).requirementIds
    if (requirementIds?.length) {
      const own = await Requirement.query()
        .where('projectId', project.id)
        .whereIn('id', requirementIds)
        .select('id')
      if (own.length !== requirementIds.length) {
        return response.unprocessableEntity(REQUIREMENTS_NOT_OF_PROJECT)
      }
    }
    if (ids.length === 0) return refuseReview(response, RequirementReviewRefusal.NothingToJudge)
    // The provider must be usable before anything is queued; no model is called here.
    const built = await userLanguageModel(provider, user)
    if ('problem' in built)
      return response.unprocessableEntity({ error: { message: built.problem } })
    if ('notFound' in built) return response.notFound(SUBSCRIPTION_NOT_FOUND)
    if ('reason' in built) return response.badGateway(llmFailure(built.reason))

    const run = await startRun(
      project,
      {
        kind: AiRunKind.RequirementVerdicts,
        params: { requirementIds: ids, locale: locale ?? 'en' },
        provider,
        capUsd: cap,
      },
      async (runId) => {
        await JudgeRequirementsJob.dispatch({ runId })
      },
    )
    if (run === 'run_in_progress') {
      return refuseReview(response, RequirementReviewRefusal.RunInProgress)
    }
    if (run === 'unavailable') return response.serviceUnavailable(RUN_NOT_QUEUED)
    logger.info(
      { runId: run.id, codeMapId: latest.id, kind: provider.kind, requirements: ids.length },
      'requirement verdicts run queued',
    )
    return response.created(serializeRun(run))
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

const REQUIREMENTS_NOT_OF_PROJECT = {
  error: { message: 'Some of these requirements are not requirements of this project' },
} as const

/**
 * The requirements a run judges on `codeMap` (at most a run's worth, in id order), those left out
 * because their verdict is current (none with the scope `all`), and those whose confirmed links
 * name no file a verdict can read.
 */
async function judgeable(
  projectId: number,
  codeMap: CodeMap | null,
  scope: VerdictRunScope = 'pending',
): Promise<{ requirementIds: number[]; upToDate: number; unreadable: number[] }> {
  const read = codeMap ? await readLinkableMap(codeMap) : 'no_graph'
  if (read === 'no_graph') return { requirementIds: [], upToDate: 0, unreadable: [] }
  const { readable, unreadable } = await judgeableRequirements(projectId, read.nodes)
  const verdicts =
    scope === 'all'
      ? []
      : await RequirementVerdict.query()
          .where('projectId', projectId)
          .whereNull('staleAt')
          .select('requirementId')
  const judged = new Set(verdicts.map((verdict) => verdict.requirementId))
  const asked = readable.filter((id) => !judged.has(id))
  return {
    requirementIds: asked.slice(0, REQUIREMENT_REVIEW_LIMITS.requirementsPerReview),
    upToDate: readable.length - asked.length,
    unreadable,
  }
}
