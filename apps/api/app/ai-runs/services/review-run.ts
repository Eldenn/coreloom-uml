import type { Logger } from '@adonisjs/core/logger'
import { AI_RUN_LIMITS, AiRunKind, AiRunOutcome, AiRunStatus } from '#app/ai-runs/constants/ai-runs'
import AiRun from '#app/ai-runs/models/ai-run'
import {
  advance,
  type EndedRunStatus,
  finishRun,
  markRunning,
  runSignal,
} from '#app/ai-runs/services/ai-runs'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { sourceCommit } from '#app/code-maps/services/code-source'
import Project from '#app/projects/models/project'
import { RequirementReviewRefusal } from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import {
  endReview,
  type OpeningRefusal,
  openReview,
  reopenReview,
} from '#app/requirement-verdicts/services/requirement-reviews'
import {
  codeRulesEnabled,
  requirementVerdictsEnabled,
} from '#app/requirement-verdicts/services/requirement-verdicts-flag'
import type { ProviderOutcome, Refused } from '#app/requirement-verdicts/services/review-call'
import { roundSpent } from '#app/requirement-verdicts/services/review-cost'
import User from '#app/users/models/user'

/*
 * What every run that calls the owner's model in a review session does around its items (a
 * module's rule pass, a requirement's verdict): only a queued run of its kind starts, and only
 * while its kind's flags are still on for its owner; the session is opened for the run on the
 * project's newest ready map (the sandbox cloned at its commit and cut off, the run's cap reserved
 * and settled in the session's row) and ended in a `finally`, which kills the sandbox; the run's
 * row is read before the clone and between two items, and the loop stops on a cancel or once the
 * run is no longer `running` (the sweep ended it); a run stops past `AI_RUN_LIMITS.hardLimitMs`;
 * a sandbox that is gone is opened again once per item; a job that returns ends its run
 * (`finishRun`). A job that never returns (a dead worker) leaves its run to the sweep
 * (`PruneRequirementReviewSandboxesJob`), and a job delivered again for a run already `running`
 * (BullMQ runs a stalled job again) ends it `failed` (`interrupted`) with its open session: it
 * never goes through the items a second time. The provider (a kind and a model, never a
 * credential) and the cap are the run's row's, and the credential is resolved in each call. Logs
 * hold ids, counts, cost, durations and reasons: never an item, a path, a code key, a text or
 * source.
 */

export type RunEnd = { status: EndedRunStatus; outcome?: AiRunOutcome }

export const failed = (outcome: AiRunOutcome): RunEnd => ({ status: AiRunStatus.Failed, outcome })
export const done = (outcome?: AiRunOutcome): RunEnd => ({ status: AiRunStatus.Done, outcome })

/** After an item: how the run ends, `sandbox_gone` to try it once more, or null to go on. */
export type ItemEnd = RunEnd | 'sandbox_gone' | null

export type ReviewRunContext = {
  run: AiRun
  review: RequirementReview
  user: User
  provider: { kind: string; model: string }
}

/** Why a run whose session could not be opened, or opened again, ends. */
const OPENING_OUTCOMES: Record<OpeningRefusal, AiRunOutcome> = {
  [RequirementReviewRefusal.Busy]: AiRunOutcome.Busy,
  [RequirementReviewRefusal.TooManyReviews]: AiRunOutcome.TooManyReviews,
  [RequirementReviewRefusal.GithubAccess]: AiRunOutcome.GithubAccess,
  [RequirementReviewRefusal.GithubUnreachable]: AiRunOutcome.GithubUnreachable,
  [RequirementReviewRefusal.CloneFailed]: AiRunOutcome.CloneFailed,
  [RequirementReviewRefusal.Unavailable]: AiRunOutcome.SandboxUnavailable,
  [RequirementReviewRefusal.Expired]: AiRunOutcome.TimeLimit,
  // Something else ended the run's session (the sweep, another opening of the project).
  [RequirementReviewRefusal.Ended]: AiRunOutcome.Interrupted,
}

/**
 * What a call that judged or proposed nothing means for its run: a refusal of `skipped` passes the
 * item over (as does `out_of_time`), the cap ends the run `done`, a gone sandbox asks for one more
 * try, and a provider that failed or cannot be used ends it `failed`. The session is the run's
 * alone and its provider the run's, so no other refusal is expected: `error`.
 */
export function unsuccessfulEnd(
  outcome: Refused<RequirementReviewRefusal> | ProviderOutcome,
  skipped: readonly RequirementReviewRefusal[],
): ItemEnd {
  switch (outcome.kind) {
    case 'refused':
      if (skipped.includes(outcome.refusal)) return null
      switch (outcome.refusal) {
        case RequirementReviewRefusal.CapReached:
          return done(AiRunOutcome.CapReached)
        case RequirementReviewRefusal.SandboxGone:
          return 'sandbox_gone'
        // Too little of the call's own deadline was left before it started: the item is passed
        // over, the reservation given back, and the run goes on.
        case RequirementReviewRefusal.OutOfTime:
          return null
        case RequirementReviewRefusal.Expired:
          return failed(AiRunOutcome.TimeLimit)
        case RequirementReviewRefusal.MapGone:
          return failed(AiRunOutcome.NoMap)
        default:
          return failed(AiRunOutcome.Error)
      }
    case 'provider_failed':
      return failed(AiRunOutcome.ProviderFailed)
    case 'provider_problem':
    case 'provider_not_found':
      return failed(AiRunOutcome.ProviderProblem)
  }
}

export type ReviewLoop<Item> = {
  runId: number
  kind: AiRunKind
  logger: Pick<Logger, 'info' | 'error'>
  /** What the log lines are called: `<label>`, `<label> failed`, `<label> session not ended`. */
  label: string
  /** The items the route stored on the run, in order; null when its params do not read. */
  items: (params: Record<string, unknown>) => Item[] | null
  /** One item, one call at most. */
  item: (context: ReviewRunContext, item: Item) => Promise<ItemEnd>
  /** The counts of the run's last log line, given how many items it went through. */
  counts: (items: number) => Record<string, number>
  /** The clock the hard limit is read on, in milliseconds (`performance.now` unless given). */
  now?: () => number
}

/** Whether the flags of a kind of run are on for `user`. */
function kindEnabled(kind: AiRunKind, user: User): Promise<boolean> {
  return kind === AiRunKind.CodeRules ? codeRulesEnabled(user) : requirementVerdictsEnabled(user)
}

type LoopState = { review: RequirementReview | null; items: number }

export async function runReviewLoop<Item>(loop: ReviewLoop<Item>): Promise<void> {
  const now = loop.now ?? (() => performance.now())
  const started = now()
  const { runId, logger, label } = loop
  const run = await AiRun.find(runId)
  if (!run || run.kind !== loop.kind) return
  if (run.status === AiRunStatus.Running) {
    // Delivered again while its run was under way: the worker that held it died (or stalled, and
    // then its loop stops at its next item). The run ends here, with the session it left open.
    const open = await RequirementReview.query().where('aiRunId', runId).whereNull('endedAt')
    for (const review of open) await close(loop, review)
    await finishRun(runId, AiRunStatus.Failed, AiRunOutcome.Interrupted)
    logger.info({ runId, sessions: open.length }, `${label} interrupted`)
    return
  }
  // Only a queued run starts: an ended one is left as it ended.
  if (run.status !== AiRunStatus.Queued) return
  const state: LoopState = { review: null, items: 0 }
  let end: RunEnd
  try {
    end = await goThrough(loop, run, () => now() - started, state)
  } catch (error) {
    logger.error(
      { runId, error: error instanceof Error ? error.name : 'unknown' },
      `${label} failed`,
    )
    end = failed(AiRunOutcome.Error)
  } finally {
    await close(loop, state.review)
  }
  await finishRun(runId, end.status, end.outcome)
  logger.info(
    {
      runId,
      reviewId: state.review?.id ?? null,
      status: end.status,
      outcome: end.outcome ?? null,
      ...loop.counts(state.items),
      spentUsd: state.review ? roundSpent(state.review.spentUsd) : 0,
      durationMs: Math.round(now() - started),
    },
    label,
  )
}

/** Ends the run's session and kills its sandbox; a failure is left to the sweep. */
async function close<Item>(loop: ReviewLoop<Item>, review: RequirementReview | null) {
  if (!review) return
  try {
    await review.refresh()
    await endReview(review)
  } catch (error) {
    loop.logger.error(
      {
        runId: loop.runId,
        reviewId: review.id,
        error: error instanceof Error ? error.name : 'unknown',
      },
      `${loop.label} session not ended`,
    )
  }
}

/** Opens the session and goes through the items, one after the other; how the run ends. */
async function goThrough<Item>(
  loop: ReviewLoop<Item>,
  run: AiRun,
  elapsed: () => number,
  state: LoopState,
): Promise<RunEnd> {
  const items = loop.items(run.params)
  if (!items) return failed(AiRunOutcome.Error)
  await markRunning(run.id, items.length)
  const stopped = await stopOf(run.id)
  if (stopped) return stopped
  const [user, project] = await Promise.all([User.find(run.userId), Project.find(run.projectId)])
  if (!user || !project) return failed(AiRunOutcome.Error)
  // The route checked the flags when the run was queued: one turned off since stops it here.
  if (!(await kindEnabled(run.kind, user))) return failed(AiRunOutcome.Error)
  const codeMap = await latestReadyCodeMap(project.id)
  if (!codeMap) return failed(AiRunOutcome.NoMap)
  const target = sourceCommit(codeMap)
  if (typeof target === 'string') return failed(target)
  const provider = { kind: run.providerKind, model: run.providerModel }

  const opened = await openReview(
    project,
    codeMap,
    target,
    provider,
    run.capUsd ?? undefined,
    user,
    run.id,
  )
  if ('refused' in opened) return failed(OPENING_OUTCOMES[opened.refused])
  const review = opened.review
  state.review = review
  const context: ReviewRunContext = { run, review, user, provider }

  for (const item of items) {
    const stopped = await stopOf(run.id)
    if (stopped) return stopped
    if (elapsed() > AI_RUN_LIMITS.hardLimitMs) return failed(AiRunOutcome.TimeLimit)
    let end = await loop.item(context, item)
    if (end === 'sandbox_gone') {
      // One new sandbox, then the item once more.
      const reopened = await reopenReview(review, target, user)
      if ('refused' in reopened) return failed(OPENING_OUTCOMES[reopened.refused])
      end = await loop.item(context, item)
      if (end === 'sandbox_gone') return failed(AiRunOutcome.SandboxUnavailable)
    }
    if (end) return end
    state.items += 1
    await advance(run.id, state.items)
  }
  return done()
}

/**
 * How the run ends when it must stop now: the owner asked (`cancelled`), or it is no longer
 * `running` (ended meanwhile: `finishRun` then leaves it as it ended); null to go on.
 */
async function stopOf(runId: number): Promise<RunEnd | null> {
  const signal = await runSignal(runId)
  if (signal === 'cancel') return { status: AiRunStatus.Cancelled }
  return signal === 'gone' ? failed(AiRunOutcome.Interrupted) : null
}
