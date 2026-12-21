import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import { AiRunKind, RUN_NOT_QUEUED } from '#app/ai-runs/constants/ai-runs'
import { serializeRun, startRun } from '#app/ai-runs/services/ai-runs'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { sourceCommit } from '#app/code-maps/services/code-source'
import { EVAL_PRICES_CHECKED_ON } from '#app/convention-evals/constants/eval-prices'
import ProposeCodeRulesJob from '#app/jobs/propose-code-rules_job'
import { llmFailure, userLanguageModel } from '#app/llm/services/language-models'
import { SUBSCRIPTION_NOT_FOUND } from '#app/llm-connections/constants/llm-connections'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'
import {
  CODE_RULE_PROPOSAL_LIMITS,
  REQUIREMENT_REVIEW_CAP,
  RequirementReviewRefusal,
  RULE_PASS_LIMITS,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import { ruleProposalCount } from '#app/requirement-verdicts/services/code-rule-proposals'
import { readLinkableMap } from '#app/requirement-verdicts/services/linkable-nodes'
import {
  ruleModules,
  ruleNodesByModule,
} from '#app/requirement-verdicts/services/module-rule-nodes'
import {
  codeRulesEnabled,
  REQUIREMENT_VERDICTS_NOT_FOUND,
} from '#app/requirement-verdicts/services/requirement-verdicts-flag'
import {
  callsEstimate,
  minCapUsd,
  RULE_PASS_CALL_BOUND,
  runCapUsd,
} from '#app/requirement-verdicts/services/review-cost'
import { RULE_RUN_MESSAGES, refuseReview } from '#app/requirement-verdicts/services/review-refusals'
import {
  reviewEstimateInput,
  startCodeRulesInput,
} from '#app/requirement-verdicts/validators/requirement-reviews-input'
import type { RuleModulesOutput } from '#app/requirement-verdicts/validators/requirement-reviews-output'

/**
 * Rules found in the code without a requirement: a run (`ProposeCodeRulesJob`, kind `code_rules`)
 * makes one pass of the owner's model per business module, in the worker, and stores what it
 * found as proposals. Here: the modules a run may read, and the route that queues one. Behind
 * `requirement-verdicts` (with `design-records` and `code-maps`) and `code-graph`, 404 while any
 * is off; session only; owner-scoped (404). No model call in a request. Logs hold ids, counts and
 * reasons: never a module, a path, a code key or a rule.
 */
export default class RequirementRuleProposalsController {
  /**
   * `GET /projects/:id/requirement-reviews/rule-modules?kind=&model=&capUsd=`: the business
   * modules of the project's newest ready map (the map a run reads), what each would read, and
   * the most a pass may cost. No model call, nothing read in a sandbox; throttled with the model
   * calls (`llmThrottle`).
   */
  async modules({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await codeRulesEnabled(user))) return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const { kind, model, capUsd } = await request.validateUsing(reviewEstimateInput)
    const codeMap = await latestReadyCodeMap(project.id)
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
      codeMapId: codeMap?.id ?? null,
      modules: listed,
      ...estimate,
      passesAllowed: callsAllowed,
      passesPerRun: RULE_PASS_LIMITS.modulesPerReview,
      defaultCapUsd: estimate.priced ? REQUIREMENT_REVIEW_CAP.defaultUsd : null,
      capTokens: estimate.priced ? null : REQUIREMENT_REVIEW_CAP.unpricedTokens,
      minCapUsd: minCapUsd(kind, model, RULE_PASS_CALL_BOUND),
      maxCapUsd: REQUIREMENT_REVIEW_CAP.maxUsd,
      pricesCheckedOn: EVAL_PRICES_CHECKED_ON,
    }
    return response.ok(answer)
  }

  /**
   * `POST /projects/:id/code-rule-runs`: queues a run on the modules named, with the provider the
   * browser keeps and the run's cap. Nothing is cloned and no model is called here: the job does
   * both. 422 for a cap below one pass or a provider that cannot be used; 409 without a ready map,
   * a GitHub repository or a commit, while the project holds as many proposals as it may
   * (`proposals_full`) and while a run of the project is queued or running (`run_in_progress`);
   * 503 when the job could not be queued.
   */
  async start({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await codeRulesEnabled(user))) return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const { moduleKeys, provider, capUsd, locale } =
      await request.validateUsing(startCodeRulesInput)
    // The cap the run takes: the one asked, else the default, which may be below one pass too.
    const cap = runCapUsd(provider.kind, provider.model, capUsd)
    if (cap !== undefined && cap < minCapUsd(provider.kind, provider.model, RULE_PASS_CALL_BOUND)) {
      return refuseReview(response, RequirementReviewRefusal.CapBelowCall, RULE_RUN_MESSAGES)
    }
    const latest = await latestReadyCodeMap(project.id)
    if (!latest) return refuseReview(response, RequirementReviewRefusal.NoMap)
    const target = sourceCommit(latest)
    if (typeof target === 'string') return refuseReview(response, target)
    // The provider must be usable before anything is queued; no model is called here.
    const built = await userLanguageModel(provider, user)
    if ('problem' in built)
      return response.unprocessableEntity({ error: { message: built.problem } })
    if ('notFound' in built) return response.notFound(SUBSCRIPTION_NOT_FOUND)
    if ('reason' in built) return response.badGateway(llmFailure(built.reason))
    // Nothing a run found could be kept: refused before anything is queued or spent.
    if ((await ruleProposalCount(project.id)) >= CODE_RULE_PROPOSAL_LIMITS.perProject) {
      return refuseReview(response, RequirementReviewRefusal.ProposalsFull)
    }

    const run = await startRun(
      project,
      {
        kind: AiRunKind.CodeRules,
        params: { moduleKeys, locale: locale ?? 'en' },
        provider,
        capUsd: cap,
      },
      async (runId) => {
        await ProposeCodeRulesJob.dispatch({ runId })
      },
    )
    if (run === 'run_in_progress') {
      return refuseReview(response, RequirementReviewRefusal.RunInProgress)
    }
    if (run === 'unavailable') return response.serviceUnavailable(RUN_NOT_QUEUED)
    logger.info(
      { runId: run.id, codeMapId: latest.id, kind: provider.kind, modules: moduleKeys.length },
      'code rules run queued',
    )
    return response.created(serializeRun(run))
  }
}
