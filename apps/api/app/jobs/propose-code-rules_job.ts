import { Job } from '@nemoventures/adonis-jobs'
import type { BullJobsOptions } from '@nemoventures/adonis-jobs/types'
import { AI_QUEUE, AiRunKind, AiRunOutcome } from '#app/ai-runs/constants/ai-runs'
import { done, runReviewLoop, unsuccessfulEnd } from '#app/ai-runs/services/review-run'
import { RequirementReviewRefusal } from '#app/requirement-verdicts/constants/requirement-reviews'
import { storeRuleProposals } from '#app/requirement-verdicts/services/code-rule-proposals'
import { proposeRulesInReview } from '#app/requirement-verdicts/services/propose-rules-in-review'

/**
 * The rules found in the code, as a run (`ai_runs`, kind `code_rules`): one pass of the owner's
 * model per business module the run names, in a review session the job opens for itself and ends
 * (`runReviewLoop`, which also reads a cancel between two modules). Each module's cleaned rules
 * are stored as proposals right after its pass (`storeRuleProposals`), so a run that stops keeps
 * what it found. Its data hold the run's id only. Never retried: a run spends the owner's money.
 * The source read lives in a pass only. Logs hold ids, counts, cost, durations and reasons: never
 * a module, a path, a code key, a rule or source.
 */
export type ProposeCodeRulesJobData = {
  runId: number
}

type Pass = { moduleKey: string; locale: 'en' | 'fr' }

/** What the route stored on the run: the modules to read, in order, and the rules' language. */
function passes(params: Record<string, unknown>): Pass[] | null {
  const { moduleKeys } = params
  if (!Array.isArray(moduleKeys)) return null
  if (!moduleKeys.every((key): key is string => typeof key === 'string')) return null
  const locale = params.locale === 'fr' ? 'fr' : 'en'
  return moduleKeys.map((moduleKey) => ({ moduleKey, locale }))
}

/** Not a module of this map, or nothing of it to read: passed over. */
const SKIPPED = [RequirementReviewRefusal.ModuleNotFound, RequirementReviewRefusal.NothingRead]

export default class ProposeCodeRulesJob extends Job<ProposeCodeRulesJobData, void> {
  static defaultQueue = AI_QUEUE

  static options: BullJobsOptions = {
    attempts: 1,
    removeOnComplete: 100,
    removeOnFail: 100,
  }

  async process(): Promise<void> {
    let stored = 0
    await runReviewLoop<Pass>({
      runId: this.data.runId,
      kind: AiRunKind.CodeRules,
      logger: this.logger,
      label: 'code rules run',
      items: passes,
      item: async ({ run, review, user, provider }, { moduleKey, locale }) => {
        const outcome = await proposeRulesInReview({
          review,
          moduleKey,
          provider,
          locale,
          user,
          // The call's own deadline is counted from here: a run has no request to fit in.
          startedAt: performance.now(),
        })
        if (outcome.kind !== 'proposed') return unsuccessfulEnd(outcome, SKIPPED)
        const kept = await storeRuleProposals(run, outcome.review, moduleKey, outcome.proposals)
        stored += kept.stored
        return kept.full ? done(AiRunOutcome.ProposalsFull) : null
      },
      counts: (modules) => ({ modules, stored }),
    })
  }
}
