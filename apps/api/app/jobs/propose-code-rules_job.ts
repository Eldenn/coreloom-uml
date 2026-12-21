import { Job } from '@nemoventures/adonis-jobs'
import type { BullJobsOptions } from '@nemoventures/adonis-jobs/types'
import {
  AI_QUEUE,
  AI_RUN_LIMITS,
  AiRunKind,
  AiRunOutcome,
  AiRunStatus,
} from '#app/ai-runs/constants/ai-runs'
import AiRun from '#app/ai-runs/models/ai-run'
import {
  advance,
  cancelRequested,
  type EndedRunStatus,
  finishRun,
  markRunning,
} from '#app/ai-runs/services/ai-runs'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { sourceCommit } from '#app/code-maps/services/code-source'
import Project from '#app/projects/models/project'
import { RequirementReviewRefusal } from '#app/requirement-verdicts/constants/requirement-reviews'
import type RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import { storeRuleProposals } from '#app/requirement-verdicts/services/code-rule-proposals'
import { proposeRulesInReview } from '#app/requirement-verdicts/services/propose-rules-in-review'
import {
  endReview,
  type OpeningRefusal,
  openReview,
  reopenReview,
} from '#app/requirement-verdicts/services/requirement-reviews'
import { roundSpent } from '#app/requirement-verdicts/services/review-cost'
import User from '#app/users/models/user'

/**
 * The rules found in the code, as a run (`ai_runs`, kind `code_rules`): one pass of the owner's
 * model per business module the run names, in a review session the job opens for itself (the
 * sandbox cloned at the newest ready map's commit and cut off, the run's cap reserved and settled
 * in the session's row) and ends in a `finally`, which kills the sandbox. Each module's cleaned
 * rules are stored as proposals right after its pass (`storeRuleProposals`), so a run that stops
 * keeps what it found. Its data hold the run's id only: the provider (a kind and a model, never a
 * credential) and the cap are the run's row's, and the credential is resolved in each pass. A
 * cancel is read between two modules. Never retried: a run spends the owner's money. The source
 * read lives in a pass only. Logs hold ids, counts, cost, durations and reasons: never a module, a
 * path, a code key, a rule or source.
 */
export type ProposeCodeRulesJobData = {
  runId: number
}

type RunEnd = { status: EndedRunStatus; outcome?: AiRunOutcome }

const failed = (outcome: AiRunOutcome): RunEnd => ({ status: AiRunStatus.Failed, outcome })
const done = (outcome?: AiRunOutcome): RunEnd => ({ status: AiRunStatus.Done, outcome })

/** Why a run whose session could not be opened, or opened again, ends. */
const OPENING_OUTCOMES: Record<OpeningRefusal, AiRunOutcome> = {
  [RequirementReviewRefusal.Busy]: AiRunOutcome.Busy,
  [RequirementReviewRefusal.TooManyReviews]: AiRunOutcome.TooManyReviews,
  [RequirementReviewRefusal.Unavailable]: AiRunOutcome.SandboxUnavailable,
  [RequirementReviewRefusal.Expired]: AiRunOutcome.TimeLimit,
  // Nothing but this job ends its session.
  [RequirementReviewRefusal.Ended]: AiRunOutcome.Error,
}

/** What the route stored on the run: the modules to read, in order, and the rules' language. */
function runParams(
  params: Record<string, unknown>,
): { moduleKeys: string[]; locale: 'en' | 'fr' } | null {
  const { moduleKeys, locale } = params
  if (!Array.isArray(moduleKeys)) return null
  if (!moduleKeys.every((key): key is string => typeof key === 'string')) return null
  return { moduleKeys, locale: locale === 'fr' ? 'fr' : 'en' }
}

/** What a run went through, kept outside `passes` so that `process` reads it whatever happened. */
type RunState = { review: RequirementReview | null; modules: number; stored: number }

export default class ProposeCodeRulesJob extends Job<ProposeCodeRulesJobData, void> {
  static defaultQueue = AI_QUEUE

  static options: BullJobsOptions = {
    attempts: 1,
    removeOnComplete: 100,
    removeOnFail: 100,
  }

  async process(): Promise<void> {
    const started = performance.now()
    const { runId } = this.data
    const run = await AiRun.find(runId)
    // Only a queued run starts: one already started or ended is left as it is (the sweep ends a
    // run a dead worker left running).
    if (!run || run.kind !== AiRunKind.CodeRules || run.status !== AiRunStatus.Queued) return
    const state: RunState = { review: null, modules: 0, stored: 0 }
    let end: RunEnd
    try {
      end = await this.passes(run, started, state)
    } catch (error) {
      this.logger.error(
        { runId, error: error instanceof Error ? error.name : 'unknown' },
        'code rules run failed',
      )
      end = failed(AiRunOutcome.Error)
    } finally {
      await this.close(runId, state.review)
    }
    await finishRun(runId, end.status, end.outcome)
    this.logger.info(
      {
        runId,
        reviewId: state.review?.id ?? null,
        status: end.status,
        outcome: end.outcome ?? null,
        modules: state.modules,
        stored: state.stored,
        spentUsd: state.review ? roundSpent(state.review.spentUsd) : 0,
        durationMs: Math.round(performance.now() - started),
      },
      'code rules run',
    )
  }

  /** Ends the run's session and kills its sandbox; a failure is left to the sweep. */
  private async close(runId: number, review: RequirementReview | null): Promise<void> {
    if (!review) return
    try {
      await review.refresh()
      await endReview(review)
    } catch (error) {
      this.logger.error(
        { runId, reviewId: review.id, error: error instanceof Error ? error.name : 'unknown' },
        'code rules run session not ended',
      )
    }
  }

  /** Opens the session and makes the passes, one module after the other; how the run ends. */
  private async passes(run: AiRun, started: number, state: RunState): Promise<RunEnd> {
    const params = runParams(run.params)
    if (!params) return failed(AiRunOutcome.Error)
    await markRunning(run.id, params.moduleKeys.length)
    if (await cancelRequested(run.id)) return { status: AiRunStatus.Cancelled }
    const [user, project] = await Promise.all([User.find(run.userId), Project.find(run.projectId)])
    if (!user || !project) return failed(AiRunOutcome.Error)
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
    const pass = (moduleKey: string) =>
      proposeRulesInReview({
        review,
        moduleKey,
        provider,
        locale: params.locale,
        user,
        // The call's own deadline is counted from here: a run has no request to fit in.
        startedAt: performance.now(),
      })

    for (const moduleKey of params.moduleKeys) {
      if (await cancelRequested(run.id)) return { status: AiRunStatus.Cancelled }
      if (performance.now() - started > AI_RUN_LIMITS.hardLimitMs) {
        return failed(AiRunOutcome.TimeLimit)
      }
      let outcome = await pass(moduleKey)
      if (outcome.kind === 'refused' && outcome.refusal === RequirementReviewRefusal.SandboxGone) {
        // One new sandbox, then the module once more.
        const reopened = await reopenReview(review, target, user)
        if ('refused' in reopened) return failed(OPENING_OUTCOMES[reopened.refused])
        outcome = await pass(moduleKey)
      }
      switch (outcome.kind) {
        case 'proposed': {
          const kept = await storeRuleProposals(run, outcome.review, moduleKey, outcome.proposals)
          state.stored += kept.stored
          if (kept.full) return done(AiRunOutcome.ProposalsFull)
          break
        }
        case 'refused':
          switch (outcome.refusal) {
            // Not a module of this map, or nothing of it to read: passed over.
            case RequirementReviewRefusal.ModuleNotFound:
            case RequirementReviewRefusal.NothingRead:
              break
            case RequirementReviewRefusal.CapReached:
              return done(AiRunOutcome.CapReached)
            case RequirementReviewRefusal.SandboxGone:
              return failed(AiRunOutcome.SandboxUnavailable)
            case RequirementReviewRefusal.Expired:
              return failed(AiRunOutcome.TimeLimit)
            case RequirementReviewRefusal.MapGone:
              return failed(AiRunOutcome.NoMap)
            // The session is this job's alone, its provider the run's, and the route bounds the
            // modules: none of the others is expected.
            default:
              return failed(AiRunOutcome.Error)
          }
          break
        case 'provider_failed':
          return failed(AiRunOutcome.ProviderFailed)
        case 'provider_problem':
        case 'provider_not_found':
          return failed(AiRunOutcome.ProviderProblem)
      }
      state.modules += 1
      await advance(run.id, state.modules)
    }
    return done()
  }
}
