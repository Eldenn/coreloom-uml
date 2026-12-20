import type { HttpContext } from '@adonisjs/core/http'
import CodeMap from '#app/code-maps/models/code-map'
import { EVAL_PRICES_CHECKED_ON } from '#app/convention-evals/constants/eval-prices'
import { llmFailure } from '#app/llm/services/language-models'
import { SUBSCRIPTION_NOT_FOUND } from '#app/llm-connections/constants/llm-connections'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'
import { RULE_PASS_LIMITS } from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import { readLinkableMap } from '#app/requirement-verdicts/services/linkable-nodes'
import {
  ruleModules,
  ruleNodesByModule,
} from '#app/requirement-verdicts/services/module-rule-nodes'
import { proposeRulesInReview } from '#app/requirement-verdicts/services/propose-rules-in-review'
import {
  findOwnedReview,
  REQUIREMENT_REVIEW_NOT_FOUND,
  serializeReview,
} from '#app/requirement-verdicts/services/requirement-reviews'
import { evidenceUrl } from '#app/requirement-verdicts/services/requirement-verdicts'
import {
  codeRulesEnabled,
  REQUIREMENT_VERDICTS_NOT_FOUND,
} from '#app/requirement-verdicts/services/requirement-verdicts-flag'
import { callsEstimate, RULE_PASS_CALL_BOUND } from '#app/requirement-verdicts/services/review-cost'
import {
  RULE_PASS_MESSAGES,
  refuseReview,
} from '#app/requirement-verdicts/services/review-refusals'
import { reviewExpired } from '#app/requirement-verdicts/services/review-spend'
import {
  proposeRulesInput,
  reviewEstimateInput,
} from '#app/requirement-verdicts/validators/requirement-reviews-input'
import type {
  RuleModulesOutput,
  RuleProposalsOutput,
} from '#app/requirement-verdicts/validators/requirement-reviews-output'

/**
 * Rules found in the code without a requirement: one pass of the owner's model per business
 * module, in a requirement review session (its sandbox, its cap, its one call at a time), from the
 * browser so that each fits in what the proxy allows one request. Behind `requirement-verdicts`
 * (with `design-records` and `code-maps`) and `code-graph`, 404 while any is off; session only;
 * owner-scoped (404). Nothing of a proposal is stored: the owner accepts each rule through the
 * requirement creation route. Logs hold ids, counts, tokens, cost, durations and failure reasons:
 * never a module, a path, a code key, a rule, a prompt or source.
 */
export default class RequirementRuleProposalsController {
  /**
   * `GET /projects/:id/requirement-reviews/rule-modules?kind=&model=&capUsd=`: the business
   * modules of the map the project's open review session reads (the map a pass reads: never
   * another), what each would read, and the most a pass may cost. Without an open session,
   * `review` is null and no module is listed: the screen asks the owner to open one. No model
   * call, nothing read in a sandbox; throttled with the model calls (`llmThrottle`).
   */
  async modules({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await codeRulesEnabled(user))) return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const { kind, model, capUsd } = await request.validateUsing(reviewEstimateInput)
    const review = await RequirementReview.query()
      .where('projectId', project.id)
      .whereNull('endedAt')
      .first()
    const codeMap = review?.codeMapId ? await CodeMap.find(review.codeMapId) : null
    const read = codeMap ? await readLinkableMap(codeMap) : 'no_graph'
    const modules =
      read === 'no_graph' ? [] : ruleModules(read.graph, ruleNodesByModule(read.map, read.graph))
    const listed = modules.map((module) => ({
      ...module,
      readable: Object.values(module.nodes).some((count) => count > 0),
    }))
    const readable = Math.min(
      listed.filter((module) => module.readable).length,
      RULE_PASS_LIMITS.modulesPerReview,
    )
    const { callsAllowed, ...estimate } = callsEstimate(
      readable,
      kind,
      model,
      capUsd,
      RULE_PASS_CALL_BOUND,
    )
    const answer: RuleModulesOutput = {
      review: review
        ? {
            id: review.id,
            expired: reviewExpired(review),
            passes: { made: review.rulePasses, max: RULE_PASS_LIMITS.modulesPerReview },
          }
        : null,
      codeMapId: codeMap?.id ?? null,
      modules: listed,
      ...estimate,
      passesAllowed: callsAllowed,
      passesPerReview: RULE_PASS_LIMITS.modulesPerReview,
      pricesCheckedOn: EVAL_PRICES_CHECKED_ON,
    }
    return response.ok(answer)
  }

  /**
   * `POST /requirement-reviews/:id/rule-proposals`: one pass on one module, one call of the
   * owner's model (`proposeRulesInReview`). Answers the cleaned proposals and stores none. 409 for
   * a state to resolve (`busy`, `cap_reached`, `review_full`, `ended`, `expired`,
   * `provider_changed`, `map_gone`, `sandbox_gone`), 404 `module_not_found`, 422 `nothing_read`,
   * 503 `out_of_time`, 502 `{ reason }` when the provider failed (the call still counted).
   */
  async store({ params, request, auth, response }: HttpContext) {
    const startedAt = performance.now()
    const user = auth.getUserOrFail()
    if (!(await codeRulesEnabled(user))) return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const review = await findOwnedReview(params.id, user)
    if (!review) return response.notFound(REQUIREMENT_REVIEW_NOT_FOUND)
    const { moduleKey, provider, locale } = await request.validateUsing(proposeRulesInput)
    const outcome = await proposeRulesInReview({
      review,
      moduleKey,
      provider,
      locale: locale ?? 'en',
      user,
      startedAt,
    })
    switch (outcome.kind) {
      case 'proposed': {
        const reviewed = outcome.review
        const answer: RuleProposalsOutput = {
          moduleKey,
          commit: reviewed.commit,
          proposals: outcome.proposals.map((proposal) => ({
            statement: proposal.statement,
            category: proposal.category,
            priority: proposal.priority,
            evidence: proposal.evidence.map((item) => ({
              path: item.path,
              fromLine: item.fromLine,
              toLine: item.toLine,
              url: evidenceUrl(reviewed.repositoryUrl, reviewed.commit, item),
            })),
            codeKeys: proposal.codeKeys,
          })),
          review: serializeReview(reviewed),
          passes: { made: reviewed.rulePasses, max: RULE_PASS_LIMITS.modulesPerReview },
          dropped: outcome.dropped,
          files: outcome.files,
        }
        return response.ok(answer)
      }
      case 'refused':
        return refuseReview(response, outcome.refusal, RULE_PASS_MESSAGES)
      case 'provider_problem':
        return response.unprocessableEntity({ error: { message: outcome.problem } })
      case 'provider_not_found':
        return response.notFound(SUBSCRIPTION_NOT_FOUND)
      case 'provider_failed':
        return response.badGateway(llmFailure(outcome.reason))
    }
  }
}
