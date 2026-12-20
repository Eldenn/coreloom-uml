// Query and mutation hooks for requirement links to the code and requirement verdicts (behind
// `requirement-verdicts`, with `design-records` and `code-maps`): where a requirement lives in the
// code, then whether the code there holds it, judged by the owner's own model in a review session.
// The review is a loop run from this browser, one request per requirement so that each fits in what
// the proxy allows one; what it decides after each answer is `nextStep` (`requirement-review.ts`).
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as React from 'react'

import { client, TuyauError } from '@/lib/client'
import { designReviewKey } from '@/lib/design-records'
import { useFeature } from '@/lib/feature-flags'
import {
  MODEL_CALL,
  type ProviderCallFailure,
  providerCallFailure,
  type StoredProvider,
} from '@/lib/llm-provider'
import { callBody } from '@/lib/llm-provider-body'
import {
  type Attempt,
  BUSY_WAIT_MS,
  FRESH_ATTEMPT,
  type LoopStep,
  nextStep,
  type OpenStop,
  openStop,
  refusedAnswer,
  renewalStop,
  renewedCap,
  reopenStep,
  retriedAttempt,
  type SkipReason,
  type StopReason,
  type VerdictAnswer,
} from '@/lib/requirement-review'

type LinksBody = Awaited<ReturnType<typeof client.api.projects.requirementCodeLinks.index>>
export type RequirementCodeLink = LinksBody['links'][number]
type VerdictsBody = Awaited<ReturnType<typeof client.api.projects.requirementVerdicts.index>>
export type RequirementVerdict = VerdictsBody['verdicts'][number]
export type ReviewEstimate = Awaited<
  ReturnType<typeof client.api.projects.requirementReviews.estimate>
>
export type RequirementReview = Awaited<
  ReturnType<typeof client.api.requirementReviews.show>
>['review']
export type LinkProposal = Awaited<
  ReturnType<typeof client.api.requirements.codeLinks.proposals.store>
>

/** Same limit as the API (`CODE_MAP_LIMITS.codeKey`). */
export const CODE_KEY_MAX_LENGTH = 1300

/**
 * Whether requirement links and verdicts are on for the signed-in user: `requirement-verdicts`
 * with the `design-records` and `code-maps` it reads (the API answers 404 otherwise).
 */
export function useRequirementVerdictsOn(): boolean {
  const verdicts = useFeature('requirement-verdicts')
  const designRecords = useFeature('design-records')
  const codeMaps = useFeature('code-maps')
  return verdicts && designRecords && codeMaps
}

const keys = {
  all: (projectId: number) => ['requirement-verdicts', projectId] as const,
  links: (projectId: number) => [...keys.all(projectId), 'links'] as const,
  verdicts: (projectId: number) => [...keys.all(projectId), 'verdicts'] as const,
  estimate: (projectId: number, provider: StoredProvider | null) =>
    [...keys.all(projectId), 'estimate', provider?.kind ?? null, provider?.model ?? null] as const,
}

/** The project's query keys of links, verdicts and reviews: what a review's write refreshes. */
export const requirementReviewKeys = keys

/** After a write: the links, the verdicts, the estimate (what can be judged) and the design review. */
function useRefresh(projectId: number) {
  const queryClient = useQueryClient()
  return React.useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.all(projectId) }),
        queryClient.invalidateQueries({ queryKey: designReviewKey(projectId) }),
      ]),
    [queryClient, projectId],
  )
}

/** Every link of the project's requirements, with the node each names in the newest ready map. */
export function useRequirementLinks(projectId: number, enabled: boolean) {
  return useQuery({
    queryKey: keys.links(projectId),
    queryFn: () => client.api.projects.requirementCodeLinks.index({ params: { id: projectId } }),
    enabled,
  })
}

/** The owner's model proposes where one requirement lives in the code; nothing is confirmed. */
export function useProposeLinks(projectId: number) {
  const onSettled = useRefresh(projectId)
  return useMutation({
    mutationFn: ({
      requirementId,
      provider,
    }: {
      requirementId: number
      provider: StoredProvider
    }) =>
      client.api.requirements.codeLinks.proposals.store({
        params: { id: requirementId },
        body: callBody(provider),
        ...MODEL_CALL,
      }),
    onSettled,
  })
}

/** Links a node of the newest ready map by its code key (422 when the key names none). */
export function useAddLink(projectId: number) {
  const onSuccess = useRefresh(projectId)
  return useMutation({
    mutationFn: ({ requirementId, codeKey }: { requirementId: number; codeKey: string }) =>
      client.api.requirements.codeLinks.store({ params: { id: requirementId }, body: { codeKey } }),
    onSuccess,
  })
}

/** Confirms or dismisses a link. */
export function useDecideLink(projectId: number) {
  const onSettled = useRefresh(projectId)
  return useMutation({
    mutationFn: ({ id, state }: { id: number; state: 'confirmed' | 'dismissed' }) =>
      client.api.requirementCodeLinks.update({ params: { id }, body: { state } }),
    onSettled,
  })
}

export function useRemoveLink(projectId: number) {
  const onSettled = useRefresh(projectId)
  return useMutation({
    mutationFn: (id: number) => client.api.requirementCodeLinks.destroy({ params: { id } }),
    onSettled,
  })
}

/** The current verdict of each requirement. */
export function useRequirementVerdicts(projectId: number, enabled: boolean) {
  return useQuery({
    queryKey: keys.verdicts(projectId),
    queryFn: () => client.api.projects.requirementVerdicts.index({ params: { id: projectId } }),
    enabled,
  })
}

/** Marks a verdict done, dismissed or open again. */
export function useResolveVerdict(projectId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      resolution,
    }: {
      id: number
      resolution: RequirementVerdict['resolution']
    }) => client.api.requirementVerdicts.update({ params: { id }, body: { resolution } }),
    onSuccess: ({ verdict }) => {
      queryClient.setQueryData<VerdictsBody>(
        keys.verdicts(projectId),
        (old) =>
          old && {
            verdicts: old.verdicts.map((item) => (item.id === verdict.id ? verdict : item)),
          },
      )
    },
  })
}

/** What a review would judge and the most it may cost with `provider` and `capUsd`. */
export function useReviewEstimate(
  projectId: number,
  provider: StoredProvider | null,
  capUsd: number | null,
) {
  return useQuery({
    queryKey: [...keys.estimate(projectId, provider), capUsd] as const,
    queryFn: () =>
      client.api.projects.requirementReviews.estimate({
        params: { id: projectId },
        query: {
          kind: provider?.kind ?? 'anthropic',
          model: provider?.model ?? '',
          ...(capUsd === null ? {} : { capUsd }),
        },
      }),
    enabled: provider !== null,
    // A new cap keeps the figures shown until the new ones arrive.
    placeholderData: keepPreviousData,
  })
}

/** Where a review loop stands, for the screen. */
export interface ReviewProgress {
  /** The requirements to judge, in order. */
  total: number
  /** The requirements answered so far (judged or passed over). */
  answered: number
  judged: number
  /** The requirement being judged, or null between two. */
  current: number | null
  skipped: { requirementId: number; why: SkipReason }[]
  /** Why the loop stopped before the end, or null. */
  stopped: StopReason | OpenStop | 'stopped' | null
  /** The failure behind `provider`, `failed` or `not_opened`. */
  failure: ProviderCallFailure | null
  /** The session as the last answer gave it: what it spent, against its cap. */
  review: RequirementReview | null
  /** What the sessions this loop replaced (too old) spent, in US dollars. */
  spentBeforeUsd: number
  /** The owner's cap for the whole loop, or null when it is capped in tokens. */
  capUsd: number | null
}

const START: ReviewProgress = {
  total: 0,
  answered: 0,
  judged: 0,
  current: null,
  skipped: [],
  stopped: null,
  failure: null,
  review: null,
  spentBeforeUsd: 0,
  capUsd: null,
}

/** What every loop run in a review session carries: its provider, its cap and its language. */
export interface LoopRun {
  provider: StoredProvider
  /** Ignored for a provider with no price table, which is capped in tokens. */
  capUsd?: number
  locale: 'en' | 'fr'
}

export interface ReviewRun extends LoopRun {
  requirementIds: readonly number[]
}

/** Waits `ms`, or less when `signal` aborts. */
export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true },
    )
  })
}

/** Read through a function, so that a check after an `await` is not narrowed away. */
export const isAborted = (signal: AbortSignal) => signal.aborted

/** A failed request, as the loop reads it. */
export function answerOf(error: unknown, signal: AbortSignal): VerdictAnswer {
  if (error instanceof TuyauError && !isAborted(signal))
    return refusedAnswer(error.status ?? 0, error.response)
  return { kind: 'lost' }
}

/** Ends a session; best effort: the API's sweep kills its sandbox anyway. */
export async function endReview(id: number): Promise<void> {
  try {
    await client.api.requirementReviews.destroy({ params: { id } })
  } catch {
    // The sandbox ends by itself after `idleMs`, and the sweep kills what is left.
  }
}

/** Opens a session: the one request that clones. */
export async function openReview(
  projectId: number,
  provider: StoredProvider,
  capUsd: number | undefined,
  signal: AbortSignal,
): Promise<{ review: RequirementReview } | { error: unknown; answer: VerdictAnswer }> {
  try {
    return await client.api.projects.requirementReviews.store({
      params: { id: projectId },
      body: { ...callBody(provider), ...(capUsd === undefined ? {} : { capUsd }) },
      signal,
      ...MODEL_CALL,
    })
  } catch (error) {
    return { error, answer: answerOf(error, signal) }
  }
}

/** A new sandbox for a session whose sandbox is gone, answered as the loop reads it. */
async function reopenReview(
  projectId: number,
  reviewId: number,
  signal: AbortSignal,
): Promise<VerdictAnswer> {
  try {
    await client.api.projects.requirementReviews.sandbox({
      params: { id: projectId, reviewId },
      signal,
      ...MODEL_CALL,
    })
    return { kind: 'judged' }
  } catch (error) {
    return answerOf(error, signal)
  }
}

/** One call of a loop (a verdict, a rule pass), as the loop reads it. */
export interface Judged {
  answer: VerdictAnswer
  review?: RequirementReview
  error?: unknown
}

export interface Settled<J extends Judged = Judged> {
  step: LoopStep
  outcome: J
}

/**
 * The loop's state across its items (requirements, modules): the session it calls in (replaced
 * once when too old), what stops it, and how it tells the screen of a new session.
 */
export interface Loop {
  projectId: number
  run: LoopRun
  signal: AbortSignal
  review: RequirementReview
  renewed: boolean
  spentBeforeUsd: number
  /** A new session replaced one too old; `spentBeforeUsd`: what the replaced ones spent. */
  onRenewed: (review: RequirementReview, spentBeforeUsd: number) => void
}

async function judgeOnce(loop: Loop, requirementId: number): Promise<Judged> {
  try {
    const judged = await client.api.requirementReviews.verdicts.store({
      params: { id: loop.review.id },
      // The session's provider: the API refuses another one (`provider_changed`).
      body: { requirementId, ...callBody(loop.run.provider), locale: loop.run.locale },
      signal: loop.signal,
      ...MODEL_CALL,
    })
    loop.review = judged.review
    return { answer: { kind: 'judged' }, review: judged.review }
  } catch (error) {
    return { answer: answerOf(error, loop.signal), error }
  }
}

/**
 * Replaces a session too old with a new one, given what the owner's cap has left; the step that
 * stops the loop when it cannot be opened, else null.
 */
async function renewReview(loop: Loop): Promise<LoopStep | null> {
  const old = loop.review
  const capUsd = renewedCap(loop.run.capUsd, loop.spentBeforeUsd + old.spentUsd)
  void endReview(old.id)
  const opened = await openReview(loop.projectId, loop.run.provider, capUsd, loop.signal)
  if ('error' in opened) return { action: 'stop', why: renewalStop(openStop(opened.answer)) }
  loop.renewed = true
  loop.spentBeforeUsd += old.spentUsd
  loop.review = opened.review
  loop.onRenewed(opened.review, loop.spentBeforeUsd)
  return null
}

/** Carries out a step that tries the requirement again; the next step decided, or null to retry. */
async function retry(loop: Loop, step: LoopStep, attempt: Attempt): Promise<LoopStep | null> {
  if (step.action === 'wait') await pause(BUSY_WAIT_MS, loop.signal)
  if (step.action === 'renew') return renewReview(loop)
  if (step.action !== 'reopen') return null
  const answer = await reopenReview(loop.projectId, loop.review.id, loop.signal)
  if (isAborted(loop.signal)) return null
  const next = reopenStep(answer, attempt, loop.renewed)
  return next.action === 'again' ? null : next
}

const RETRIES = new Set<LoopStep['action']>(['reopen', 'wait', 'again', 'renew'])

/**
 * One item of a loop (`once` makes its call), tried again as `nextStep` and `reopenStep` say (a
 * sandbox reopened once, a busy session waited for once, a call short of time asked again once, a
 * session too old replaced once in the loop), until a step moves on or stops; null once the owner
 * stopped the loop.
 */
export async function settleItem<J extends Judged>(
  loop: Loop,
  once: () => Promise<J>,
): Promise<Settled<J> | null> {
  let attempt: Attempt = FRESH_ATTEMPT
  for (;;) {
    const outcome = await once()
    if (isAborted(loop.signal)) return null
    let step = nextStep(outcome.answer, attempt, loop.renewed)
    while (RETRIES.has(step.action)) {
      attempt = retriedAttempt(attempt, step)
      // Null: ask the requirement again; else what the retry decided (a stop, or another retry).
      const decided = await retry(loop, step, attempt)
      if (isAborted(loop.signal)) return null
      if (decided === null) break
      step = decided
    }
    if (!RETRIES.has(step.action)) return { step, outcome }
  }
}

/** The progress after a requirement settled. */
function afterStep(old: ReviewProgress, requirementId: number, settled: Settled): ReviewProgress {
  const { step, outcome } = settled
  switch (step.action) {
    case 'next':
      return {
        ...old,
        answered: old.answered + 1,
        judged: old.judged + 1,
        review: outcome.review ?? old.review,
      }
    case 'skip':
      return {
        ...old,
        answered: old.answered + 1,
        skipped: [...old.skipped, { requirementId, why: step.why }],
      }
    case 'stop':
      return {
        ...old,
        stopped: step.why,
        failure:
          step.why === 'provider' || step.why === 'failed'
            ? providerCallFailure(outcome.error)
            : null,
      }
    default:
      return old
  }
}

/**
 * A review: opens a session (the one request that clones), then judges each requirement in turn,
 * one request each, then ends the session (`DELETE`) whatever happened: at the end of the list,
 * on a stop decided by `nextStep`, when the owner stops it (`stop`) or when the screen goes away.
 */
export function useRequirementReview(projectId: number) {
  const queryClient = useQueryClient()
  const refresh = useRefresh(projectId)
  const [progress, setProgress] = React.useState<ReviewProgress>(START)
  const abort = React.useRef<AbortController | null>(null)

  // The screen going away stops the loop, which then ends the session.
  React.useEffect(
    () => () => {
      abort.current?.abort()
    },
    [],
  )

  const mutation = useMutation({
    mutationFn: async (run: ReviewRun) => {
      const controller = new AbortController()
      abort.current = controller
      const { signal } = controller
      setProgress({ ...START, total: run.requirementIds.length, capUsd: run.capUsd ?? null })
      const opened = await openReview(projectId, run.provider, run.capUsd, signal)
      if ('error' in opened) {
        abort.current = null
        const why = isAborted(signal) ? 'stopped' : openStop(opened.answer)
        setProgress((old) => ({
          ...old,
          stopped: why,
          failure: why === 'not_opened' ? providerCallFailure(opened.error) : null,
        }))
        await refresh()
        return
      }
      const loop: Loop = {
        projectId,
        run,
        signal,
        review: opened.review,
        renewed: false,
        spentBeforeUsd: 0,
        onRenewed: (renewed, spentBeforeUsd) => {
          setProgress((old) => ({ ...old, review: renewed, spentBeforeUsd }))
        },
      }
      setProgress((old) => ({ ...old, review: opened.review }))
      try {
        for (const requirementId of run.requirementIds) {
          if (isAborted(signal)) break
          setProgress((old) => ({ ...old, current: requirementId }))
          const settled = await settleItem(loop, () => judgeOnce(loop, requirementId))
          if (settled === null) break
          setProgress((old) => afterStep(old, requirementId, settled))
          // Each verdict shows as soon as it is stored.
          if (settled.step.action === 'next')
            void queryClient.invalidateQueries({ queryKey: keys.verdicts(projectId) })
          if (settled.step.action === 'stop') return
        }
        if (isAborted(signal)) setProgress((old) => ({ ...old, stopped: 'stopped' }))
      } finally {
        abort.current = null
        setProgress((old) => ({ ...old, current: null }))
        await endReview(loop.review.id)
        await refresh()
      }
    },
  })

  const stop = React.useCallback(() => {
    abort.current?.abort()
  }, [])

  return {
    run: mutation.mutate,
    running: mutation.isPending,
    progress,
    stop,
  }
}
