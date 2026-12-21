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
 * Ends the runs no job will end (`endAbandonedRuns`: a dead worker's, or one whose own ending
 * threw) and the sessions they left open. Then kills the recorded sandbox of every requirement
 * review session unused for `REQUIREMENT_REVIEW_LIMITS.idleMs`, ended or expired (past `maxAgeMs`,
 * or for a run's session past `hardLimitMs` or once its run is no longer active), and forgets it
 * once E2B says it is killed or gone; then lists the sandboxes E2B still holds with this instance's review metadata (running or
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
    const interrupted = await endAbandonedRuns(now)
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
        interrupted,
        count: held.length,
        killed,
        orphans,
        listed: listed === null ? 'unanswered' : listed.length,
      },
      'requirement review sandboxes pruned',
    )
  }
}

/**
 * Ends the runs a dead worker left behind, and the sessions of runs no longer active; answers how
 * many runs. `cancelled`: a run whose cancel was asked `AI_RUN_LIMITS.staleMs` ago and that no job
 * stopped. `failed` (`interrupted`): a `running` one whose row no job wrote for `staleMs` (a job
 * writes it at its start and after each item), and any active one past `hardLimitMs` and
 * `sweepMarginMs` since it started (since it was asked for while it never started): a run that
 * waited in the queue is aged from its start, as its job counts its own limit, so the sweep never
 * ends a run its job would still go on with.
 */
export async function endAbandonedRuns(now = DateTime.now()): Promise<number> {
  const ago = (ms: number) => now.minus({ milliseconds: ms }).toJSDate()
  const stale = ago(AI_RUN_LIMITS.staleMs)
  const active = () => AiRun.query().whereIn('status', [...ACTIVE_RUN_STATUSES])
  const ended = { endedAt: now.toJSDate(), updatedAt: now.toJSDate() }
  const cancelled = await active()
    .where('cancelRequestedAt', '<', stale)
    .update({ status: AiRunStatus.Cancelled, ...ended })
  const interrupted = await active()
    .where((query) => {
      query
        .where((silent) =>
          silent.where('status', AiRunStatus.Running).where('updatedAt', '<', stale),
        )
        .orWhereRaw('coalesce(started_at, created_at) < ?', [
          ago(AI_RUN_LIMITS.hardLimitMs + AI_RUN_LIMITS.sweepMarginMs),
        ])
    })
    .update({ status: AiRunStatus.Failed, outcome: AiRunOutcome.Interrupted, ...ended })
  // The sessions of runs that are no longer active: the sweep kills their sandboxes next.
  await RequirementReview.query()
    .whereNotNull('aiRunId')
    .whereNull('endedAt')
    .whereNotIn('aiRunId', active().select('id'))
    .update(ended)
  return Number(cancelled[0] ?? 0) + Number(interrupted[0] ?? 0)
}
