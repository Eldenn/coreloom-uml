import logger from '@adonisjs/core/services/logger'
import {
  type CodeRuleDrops,
  CodeRulesError,
  codeRuleExcerpts,
  type ProposedCodeRule,
  proposeCodeRules,
} from '@coreloom-uml/llm'
import CodeMap from '#app/code-maps/models/code-map'
import {
  RequirementReviewRefusal,
  RULE_PASS_LIMITS,
  RULE_PASS_PROMPT_BOUNDS,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import type RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import { storedStatements } from '#app/requirement-verdicts/services/code-rule-proposals'
import { readLinkableMap } from '#app/requirement-verdicts/services/linkable-nodes'
import {
  roundRobinByKind,
  ruleNodesByModule,
} from '#app/requirement-verdicts/services/module-rule-nodes'
import { readInReviewSandbox } from '#app/requirement-verdicts/services/requirement-review-session'
import { readReviewFiles } from '#app/requirement-verdicts/services/requirement-verdicts'
import {
  type CallRefusal,
  callTimeLeft,
  type ProviderOutcome,
  runReviewCall,
} from '#app/requirement-verdicts/services/review-call'
import {
  RULE_PASS_CALL,
  RULE_PASS_MEANINGS,
  roundSpent,
} from '#app/requirement-verdicts/services/review-cost'
import { settleCall } from '#app/requirement-verdicts/services/review-spend'
import type {
  RequirementCategory,
  RequirementPriority,
} from '#app/requirements/constants/requirement'
import Requirement from '#app/requirements/models/requirement'
import type User from '#app/users/models/user'

/*
 * One rule pass: the rules one business module's code applies that the project may not hold as
 * requirements yet, proposed by one call of the owner's model in a review session, under its cap.
 * Same order as a verdict (`runReviewCall`: the session's state and provider, its slot, the bound
 * of a pass reserved before anything is read), then the module's nodes from the session's map,
 * its files read in the session's sandbox with `READ_FILE` only (`readInReviewSandbox`: resumed
 * and cut off again first), the call within what is left of the request's deadline, and the
 * reservation settled with what it used, a failed call counting what it may have been billed.
 * A rule that repeats a requirement the project holds, or a proposal it already keeps
 * (`storedStatements`), is dropped. Nothing is stored here: the caller (`ProposeCodeRulesJob`)
 * stores the cleaned rules as proposals. The source lives in the call only. Logs hold ids, counts,
 * tokens, cost, durations and reasons only: never a module, a path, a code key, a rule or source.
 */

export type RulePassRefusal =
  | CallRefusal
  | typeof RequirementReviewRefusal.MapGone
  | typeof RequirementReviewRefusal.ModuleNotFound
  | typeof RequirementReviewRefusal.NothingRead
  | typeof RequirementReviewRefusal.SandboxGone
  | typeof RequirementReviewRefusal.OutOfTime

export type RuleProposal = ProposedCodeRule<RequirementCategory, RequirementPriority>

export type RulePassOutcome =
  | {
      kind: 'proposed'
      proposals: RuleProposal[]
      review: RequirementReview
      dropped: CodeRuleDrops
      files: { read: number; omitted: number }
    }
  | { kind: 'refused'; refusal: RulePassRefusal }
  | ProviderOutcome

const elapsed = (since: number) => Math.round(performance.now() - since)

/**
 * Proposes the rules of the module `moduleKey` (a `domain` or folder `module` node of the session
 * map's code graph) in `review` for `user`, with `provider` the session's (the run's), started at
 * `startedAt` (`performance.now()` just before: the call's deadline is counted from it).
 */
export async function proposeRulesInReview(input: {
  review: RequirementReview
  moduleKey: string
  provider: { kind: string; model: string }
  locale: 'en' | 'fr'
  user: User
  startedAt: number
}): Promise<RulePassOutcome> {
  const { moduleKey, startedAt } = input
  const log = { reviewId: input.review.id }
  return runReviewCall<RulePassOutcome, RulePassRefusal>(
    {
      review: input.review,
      provider: input.provider,
      user: input.user,
      call: RULE_PASS_CALL,
      event: 'rule pass',
      log,
    },
    async ({ review, model, provider, refuse, calling }) => {
      const codeMap = review.codeMapId ? await CodeMap.find(review.codeMapId) : null
      const read = codeMap ? await readLinkableMap(codeMap) : 'no_graph'
      if (read === 'no_graph') return refuse(RequirementReviewRefusal.MapGone)
      const module = read.graph.nodes.find(
        (node) =>
          node.key === moduleKey &&
          (node.kind === 'domain' || node.kind === 'module') &&
          node.path !== undefined,
      )
      if (!module) return refuse(RequirementReviewRefusal.ModuleNotFound)
      const nodes = roundRobinByKind(
        ruleNodesByModule(read.map, read.graph, module.key).get(module.key) ?? [],
      )
      if (nodes.length === 0) return refuse(RequirementReviewRefusal.NothingRead)
      // The files of the nodes taken one kind after the other: the first ones read cover them all.
      const paths = [...new Set(nodes.map((node) => node.path))]
      const asked = paths.slice(0, RULE_PASS_LIMITS.files)

      const files = await readInReviewSandbox(review, (sandbox) => readReviewFiles(sandbox, asked))
      if (files === 'sandbox_gone') return refuse(RequirementReviewRefusal.SandboxGone)
      const excerpts = codeRuleExcerpts(files, nodes, {
        maxBytes: RULE_PASS_LIMITS.bytes,
        maxFiles: RULE_PASS_LIMITS.files,
      })
      const counted = {
        read: excerpts.length,
        omitted: Math.max(0, paths.length - excerpts.length),
      }
      if (excerpts.length === 0) return refuse(RequirementReviewRefusal.NothingRead)
      const held = await Requirement.query()
        .where('projectId', review.projectId)
        .select('statement')
      const existing = [
        ...held.map((requirement) => requirement.statement),
        ...(await storedStatements(review.projectId)),
      ]

      const callMs = callTimeLeft(startedAt)
      if (callMs === null) return refuse(RequirementReviewRefusal.OutOfTime)
      calling()
      const callStarted = performance.now()
      try {
        const result = await proposeCodeRules(
          model,
          {
            module: { name: module.name, path: module.path },
            nodes,
            excerpts,
            existing,
            ...RULE_PASS_MEANINGS,
            locale: input.locale,
            bounds: RULE_PASS_PROMPT_BOUNDS,
          },
          { timeoutMs: callMs, maxOutputTokens: RULE_PASS_LIMITS.outputTokens },
        )
        const settled = await settleCall(review.id, result.usage, RULE_PASS_CALL)
        logger.info(
          {
            ...log,
            kind: provider.kind,
            model: provider.model,
            nodes: nodes.length,
            files: counted.read,
            omittedFiles: counted.omitted,
            rules: result.rules.length,
            dropped: result.dropped,
            inputTokens: result.usage.input,
            outputTokens: result.usage.output,
            spentUsd: roundSpent(settled.spentUsd),
            callMs: elapsed(callStarted),
            durationMs: elapsed(startedAt),
          },
          'rule pass',
        )
        return {
          kind: 'proposed',
          proposals: result.rules,
          review: settled,
          dropped: result.dropped,
          files: counted,
        }
      } catch (error) {
        if (!(error instanceof CodeRulesError)) throw error
        const settled = await settleCall(review.id, error.usage, RULE_PASS_CALL)
        logger.warn(
          {
            ...log,
            kind: provider.kind,
            reason: error.reason,
            inputTokens: error.usage.input,
            outputTokens: error.usage.output,
            spentUsd: roundSpent(settled.spentUsd),
            callMs: elapsed(callStarted),
          },
          'rule pass failed',
        )
        return { kind: 'provider_failed', reason: error.reason }
      }
    },
  )
}
