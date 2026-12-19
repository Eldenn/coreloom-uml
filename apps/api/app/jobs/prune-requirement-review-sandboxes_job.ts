import { Job } from '@nemoventures/adonis-jobs'
import type { BullJobsOptions } from '@nemoventures/adonis-jobs/types'
import { DateTime } from 'luxon'
import { REQUIREMENT_REVIEW_LIMITS } from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import { killReviewSandbox } from '#app/requirement-verdicts/services/requirement-review-session'

/**
 * Kills the recorded sandbox of every requirement review session unused for
 * `REQUIREMENT_REVIEW_LIMITS.idleMs`, or ended, and forgets it. E2B kills such a sandbox by itself
 * already (`onTimeout: 'kill'`); this sweep catches one a dead process left recorded, or one E2B
 * paused instead of letting its delay run. Scheduled every ten minutes by
 * `node ace assistant:setup`, on the default queue.
 */
export type PruneRequirementReviewSandboxesJobData = Record<string, never>

export default class PruneRequirementReviewSandboxesJob extends Job<
  PruneRequirementReviewSandboxesJobData,
  void
> {
  static options: BullJobsOptions = {
    attempts: 3,
    backoff: { type: 'exponential', delay: 60_000 },
  }

  async process(): Promise<void> {
    const idleSince = DateTime.now().minus({ milliseconds: REQUIREMENT_REVIEW_LIMITS.idleMs })
    const held = await RequirementReview.query()
      .whereNotNull('sandboxId')
      .where((query) => {
        query
          .whereNotNull('endedAt')
          .orWhereNull('sandboxUsedAt')
          .orWhere('sandboxUsedAt', '<', idleSince.toSQL() ?? '')
      })
    for (const review of held) await killReviewSandbox(review)
    this.logger.info({ count: held.length }, 'requirement review sandboxes pruned')
  }
}
