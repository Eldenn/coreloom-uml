import { Job } from '@nemoventures/adonis-jobs'
import type { BullJobsOptions } from '@nemoventures/adonis-jobs/types'
import { AI_QUEUE, AiRunKind } from '#app/ai-runs/constants/ai-runs'
import { runReviewLoop, unsuccessfulEnd } from '#app/ai-runs/services/review-run'
import { RequirementReviewRefusal } from '#app/requirement-verdicts/constants/requirement-reviews'
import { judgeInReview } from '#app/requirement-verdicts/services/judge-in-review'
import Requirement from '#app/requirements/models/requirement'

/**
 * The requirements' verdicts, as a run (`ai_runs`, kind `requirement_verdicts`): one call of the
 * owner's model per requirement the run names, in a review session the job opens for itself and
 * ends (`runReviewLoop`, which also reads a cancel between two requirements). Each verdict is
 * stored by `judgeInReview` right after its call, so a run that stops keeps what it judged. Its
 * data hold the run's id only. Never retried: a run spends the owner's money. The source read
 * lives in a call only. Logs hold ids, counts, cost, durations and reasons: never a requirement's
 * text, a path, a code key, a comment or source.
 */
export type JudgeRequirementsJobData = {
  runId: number
}

type Verdict = { requirementId: number; locale: 'en' | 'fr' }

/** What the route stored on the run: the requirements to judge, in order, the comments' language. */
function verdicts(params: Record<string, unknown>): Verdict[] | null {
  const { requirementIds } = params
  if (!Array.isArray(requirementIds)) return null
  if (!requirementIds.every((id): id is number => Number.isSafeInteger(id))) return null
  const locale = params.locale === 'fr' ? 'fr' : 'en'
  return requirementIds.map((requirementId) => ({ requirementId, locale }))
}

/** No confirmed link in this map, or no file of them to read: passed over. */
const SKIPPED = [RequirementReviewRefusal.NoLinks, RequirementReviewRefusal.NothingRead]

export default class JudgeRequirementsJob extends Job<JudgeRequirementsJobData, void> {
  static defaultQueue = AI_QUEUE

  static options: BullJobsOptions = {
    attempts: 1,
    removeOnComplete: 100,
    removeOnFail: 100,
  }

  async process(): Promise<void> {
    let judged = 0
    await runReviewLoop<Verdict>({
      runId: this.data.runId,
      kind: AiRunKind.RequirementVerdicts,
      logger: this.logger,
      label: 'requirement verdicts run',
      items: verdicts,
      item: async ({ run, review, user, provider }, { requirementId, locale }) => {
        const requirement = await Requirement.find(requirementId)
        // Deleted since the run was queued: passed over.
        if (!requirement || requirement.projectId !== run.projectId) return null
        const outcome = await judgeInReview({
          review,
          requirement,
          provider,
          locale,
          user,
          // The call's own deadline is counted from here: a run has no request to fit in.
          startedAt: performance.now(),
        })
        if (outcome.kind !== 'judged') return unsuccessfulEnd(outcome, SKIPPED)
        judged += 1
        return null
      },
      counts: (requirements) => ({ requirements, judged }),
    })
  }
}
