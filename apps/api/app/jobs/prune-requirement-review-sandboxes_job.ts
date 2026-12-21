import app from '@adonisjs/core/services/app'
import { Job } from '@nemoventures/adonis-jobs'
import type { BullJobsOptions } from '@nemoventures/adonis-jobs/types'
import { DateTime } from 'luxon'
import {
  ACTIVE_RUN_STATUSES,
  AI_RUN_LIMITS,
  AiRunOutcome,
  AiRunStatus,
} from '#app/ai-runs/constants/ai-runs'
import AiRun from '#app/ai-runs/models/ai-run'
import RepositorySandbox from '#app/assistant/services/repository-sandbox'
import {
  REQUIREMENT_REVIEW_LIMITS,
  REQUIREMENT_REVIEW_OPEN_LOCK_SECONDS,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import {
  killReviewSandbox,
  reviewSandboxMetadata,
} from '#app/requirement-verdicts/services/requirement-review-session'

/**
 * Ends as `failed` (`interrupted`) every run still queued or running past
 * `AI_RUN_LIMITS.hardLimitMs` (a dead worker's, or one whose own ending threw). Then kills the
 * recorded sandbox of every requirement review session unused for
 * `REQUIREMENT_REVIEW_LIMITS.idleMs`, ended or expired (past `maxAgeMs`, or for a run's session
 * past `hardLimitMs` or once its run is no longer active), and forgets it once E2B says it is killed
 * or gone; then lists the sandboxes E2B still holds with this instance's review metadata (running or
 * paused) and kills those no row records, but for the ones started too recently to have been
 * recorded yet (an opening under way). E2B kills an idle one by itself already
 * (`onTimeout: 'kill'`); this catches what a dead process left, a kill E2B did not answer, a
 * project or account deleted while E2B was down. Scheduled every ten minutes by
 * `node ace assistant:setup`, on the default queue.
 */
export type PruneRequirementReviewSandboxesJobData = Record<string, never>

/** An unrecorded sandbox younger than this may be an opening under way: it is left alone. */
const RECORDING_GRACE_MS = 2 * REQUIREMENT_REVIEW_OPEN_LOCK_SECONDS * 1000

export default class PruneRequirementReviewSandboxesJob extends Job<
  PruneRequirementReviewSandboxesJobData,
  void
> {
  static options: BullJobsOptions = {
    attempts: 3,
    backoff: { type: 'exponential', delay: 60_000 },
  }

  async process(): Promise<void> {
    const now = DateTime.now()
    const idleSince = now.minus({ milliseconds: REQUIREMENT_REVIEW_LIMITS.idleMs }).toJSDate()
    const bornBefore = now.minus({ milliseconds: REQUIREMENT_REVIEW_LIMITS.maxAgeMs }).toJSDate()
    const runBornBefore = now.minus({ milliseconds: AI_RUN_LIMITS.hardLimitMs }).toJSDate()
    const interrupted = await AiRun.query()
      .whereIn('status', [...ACTIVE_RUN_STATUSES])
      .where('createdAt', '<', runBornBefore)
      .update({
        status: AiRunStatus.Failed,
        outcome: AiRunOutcome.Interrupted,
        endedAt: now.toJSDate(),
        updatedAt: now.toJSDate(),
      })
    const held = await RequirementReview.query()
      .whereNotNull('sandboxId')
      .where((query) => {
        query
          .whereNotNull('endedAt')
          .orWhereNull('sandboxUsedAt')
          .orWhere('sandboxUsedAt', '<', idleSince)
          .orWhere((own) => own.whereNull('aiRunId').where('createdAt', '<', bornBefore))
          .orWhere((ofRun) =>
            ofRun.whereNotNull('aiRunId').where((aged) =>
              aged.where('createdAt', '<', runBornBefore).orWhereNotIn(
                'aiRunId',
                AiRun.query()
                  .whereIn('status', [...ACTIVE_RUN_STATUSES])
                  .select('id'),
              ),
            ),
          )
      })
    let killed = 0
    for (const review of held) if (await killReviewSandbox(review)) killed += 1

    const sandboxes = await app.container.make(RepositorySandbox)
    const listed = await sandboxes.listStartedBefore(
      reviewSandboxMetadata(),
      now.minus({ milliseconds: RECORDING_GRACE_MS }).toJSDate(),
    )
    let orphans = 0
    if (listed?.length) {
      const recorded = await RequirementReview.query()
        .whereIn('sandboxId', listed)
        .select('sandboxId')
      const known = new Set(recorded.map((row) => row.sandboxId))
      const unknown = listed.filter((id) => !known.has(id))
      await Promise.all(unknown.map((id) => sandboxes.kill(id)))
      orphans = unknown.length
    }
    this.logger.info(
      {
        interrupted: Number(interrupted[0] ?? 0),
        count: held.length,
        killed,
        orphans,
        listed: listed === null ? 'unanswered' : listed.length,
      },
      'requirement review sandboxes pruned',
    )
  }
}
