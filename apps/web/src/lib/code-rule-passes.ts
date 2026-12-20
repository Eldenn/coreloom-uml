// Query and mutation hooks for the rules found in the code without a requirement (behind
// `requirement-verdicts`, with `design-records`, `code-maps` and `code-graph`). A search runs in
// the project's open requirement review session: the owner opens one (the request that clones),
// the business modules of its map are listed with what a pass may cost, then the passes run, one
// request per module from this browser so that each fits in what the proxy allows one. What the
// loop decides after each answer is `nextStep` (`requirement-review.ts`), as for verdicts. Nothing
// of a proposal is stored by the API, nor kept here beyond the page: the screen holds them until
// the owner accepts or dismisses each one.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as React from 'react'

import { client, TuyauError } from '@/lib/client'
import { answeredAfter, type SessionRefusal, sessionRefusal } from '@/lib/code-rules'
import { useSaveRequirement } from '@/lib/design-records'
import {
  MODEL_CALL,
  type ProviderCallFailure,
  providerCallFailure,
  type StoredProvider,
} from '@/lib/llm-provider'
import { callBody } from '@/lib/llm-provider-body'
import {
  type CapProblem,
  capProblem,
  type OpenStop,
  openStop,
  type SkipReason,
  type StopReason,
} from '@/lib/requirement-review'
import {
  answerOf,
  endReview,
  isAborted,
  type Judged,
  type Loop,
  type LoopRun,
  openReview,
  type RequirementReview,
  requirementReviewKeys,
  type Settled,
  settleItem,
  useAddLink,
  useReviewEstimate,
} from '@/lib/requirement-verdicts'
import { useSettled } from '@/lib/use-settled'

export type RuleModules = Awaited<
  ReturnType<typeof client.api.projects.requirementReviews.ruleModules>
>
export type RuleModule = RuleModules['modules'][number]
export type RuleProposals = Awaited<
  ReturnType<typeof client.api.requirementReviews.ruleProposals.store>
>
export type RuleProposal = RuleProposals['proposals'][number]

/** After a session opened, ended or spent: the modules, the session, the estimate, the verdicts. */
function useRefresh(projectId: number) {
  const queryClient = useQueryClient()
  return React.useCallback(
    () => queryClient.invalidateQueries({ queryKey: requirementReviewKeys.all(projectId) }),
    [queryClient, projectId],
  )
}

/**
 * The modules of the map the project's open review session reads, and the most a pass may cost
 * with `provider` and `capUsd`; `review` is null while the project has no open session.
 */
export function useRuleModules(
  projectId: number,
  provider: StoredProvider | null,
  capUsd: number | null,
) {
  return useQuery({
    queryKey: [
      ...requirementReviewKeys.all(projectId),
      'rule-modules',
      provider?.kind ?? null,
      provider?.model ?? null,
      capUsd,
    ] as const,
    queryFn: () =>
      client.api.projects.requirementReviews.ruleModules({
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

/** How long a typed cap waits before the modules' estimate is read again for it. */
const CAP_SETTLE_MS = 400

/**
 * The modules and the cap the owner types before opening a session: the cap's bounds, its default
 * and whether the provider is priced come from the review estimate (one cap per session, shared
 * by verdicts and rule passes); the figures are read again for a cap the API accepts once the
 * owner stops typing.
 */
export function useRuleModulesForCap(projectId: number, provider: StoredProvider) {
  const bounds = useReviewEstimate(projectId, provider, null)
  const [cap, setCap] = React.useState<number | null>(null)
  const settledCap = useSettled(cap, CAP_SETTLE_MS)
  const data = bounds.data
  const asked =
    data?.priced && capProblem(settledCap, data.minCapUsd, data.maxCapUsd) === null
      ? settledCap
      : null
  const modules = useRuleModules(projectId, provider, asked)
  const capUsd = cap ?? data?.defaultCapUsd ?? null
  const problem: CapProblem | null = data?.priced
    ? capProblem(capUsd, data.minCapUsd, data.maxCapUsd)
    : null
  return { bounds, modules, capUsd, problem, setCap }
}

/** The open session the modules come from: its commit, its cap and what it spent. */
export function useReviewSession(projectId: number, reviewId: number | null) {
  return useQuery({
    queryKey: [...requirementReviewKeys.all(projectId), 'session', reviewId] as const,
    queryFn: async () =>
      (await client.api.requirementReviews.show({ params: { id: reviewId ?? 0 } })).review,
    enabled: reviewId !== null,
  })
}

/** Why a session could not be opened, as the screen says it. */
export interface OpenRefused {
  stop: OpenStop
  /** The map's own state (no map, no repository, no commit, no sandbox), when that is why. */
  refusal: SessionRefusal | null
  failure: ProviderCallFailure | null
}

/**
 * Opens the project's review session for a search (the one request that clones): it ends the
 * project's other open session. Answers why it was refused, or null once it is open.
 */
export function useOpenRuleSession(projectId: number) {
  const refresh = useRefresh(projectId)
  return useMutation({
    mutationFn: async ({
      provider,
      capUsd,
    }: {
      provider: StoredProvider
      capUsd: number | undefined
    }): Promise<OpenRefused | null> => {
      const opened = await openReview(projectId, provider, capUsd, new AbortController().signal)
      if (!('error' in opened)) return null
      const stop = openStop(opened.answer)
      const code = opened.answer.kind === 'refused' ? opened.answer.code : null
      return {
        stop,
        refusal: sessionRefusal(code),
        failure: stop === 'not_opened' ? providerCallFailure(opened.error) : null,
      }
    },
    onSettled: refresh,
  })
}

/** Ends the session: its sandbox is killed, and the modules are no longer listed. */
export function useEndRuleSession(projectId: number) {
  const refresh = useRefresh(projectId)
  return useMutation({ mutationFn: endReview, onSettled: refresh })
}

/** Where a run of rule passes stands, for the screen. */
export interface PassProgress {
  /** The modules to read, in order. */
  total: number
  /** The modules answered so far (passed or passed over). */
  answered: number
  /** Passes that answered, proposals or none. */
  passed: number
  /** The module being read, or null between two. */
  current: string | null
  skipped: { moduleKey: string; why: SkipReason }[]
  /** Why the run stopped before the end, or null. */
  stopped: StopReason | 'stopped' | null
  /** The failure behind `provider` or `failed`. */
  failure: ProviderCallFailure | null
  /** The session as the last answer gave it: what it spent, against its cap. */
  review: RequirementReview | null
  /** What the sessions this run replaced (too old) spent, in US dollars. */
  spentBeforeUsd: number
  /** The session's cap, or null when it is capped in tokens. */
  capUsd: number | null
  /** Files the passes read, and files the bounds left out. */
  files: { read: number; omitted: number }
}

const START: PassProgress = {
  total: 0,
  answered: 0,
  passed: 0,
  current: null,
  skipped: [],
  stopped: null,
  failure: null,
  review: null,
  spentBeforeUsd: 0,
  capUsd: null,
  files: { read: 0, omitted: 0 },
}

export interface PassRun extends Omit<LoopRun, 'capUsd'> {
  /** The open session the passes run in. */
  review: RequirementReview
  moduleKeys: readonly string[]
}

interface Passed extends Judged {
  answer: Judged['answer']
  proposals?: RuleProposals
}

async function passOnce(loop: Loop, moduleKey: string): Promise<Passed> {
  try {
    const answer = await client.api.requirementReviews.ruleProposals.store({
      params: { id: loop.review.id },
      // The session's provider: the API refuses another one (`provider_changed`).
      body: { moduleKey, ...callBody(loop.run.provider), locale: loop.run.locale },
      signal: loop.signal,
      ...MODEL_CALL,
    })
    loop.review = answer.review
    return { answer: { kind: 'judged' }, review: answer.review, proposals: answer }
  } catch (error) {
    return { answer: answerOf(error, loop.signal), error }
  }
}

/** The progress after a module settled. */
function afterPass(old: PassProgress, moduleKey: string, settled: Settled<Passed>): PassProgress {
  const { step, outcome } = settled
  switch (step.action) {
    case 'next': {
      const files = outcome.proposals?.files ?? { read: 0, omitted: 0 }
      return {
        ...old,
        answered: old.answered + 1,
        passed: old.passed + 1,
        review: outcome.review ?? old.review,
        files: { read: old.files.read + files.read, omitted: old.files.omitted + files.omitted },
      }
    }
    case 'skip':
      return {
        ...old,
        answered: old.answered + 1,
        skipped: [...old.skipped, { moduleKey, why: step.why }],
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
 * A run of rule passes in the open session `run.review`: each module in turn, one request each,
 * each answer's proposals handed to `onProposals` as it comes. A sandbox gone is reopened and a
 * session too old replaced (with what its cap has left) as for verdicts. The session stays open
 * once the run ends, for more modules (it ends by itself once idle, or with "End the session");
 * the owner stopping it or the screen going away aborts the request in flight.
 */
export function useRulePasses(projectId: number, onProposals: (answer: RuleProposals) => void) {
  const refresh = useRefresh(projectId)
  const [progress, setProgress] = React.useState<PassProgress>(START)
  // The modules this page has read, across runs: left out of the next run's default selection.
  const [answered, setAnswered] = React.useState<ReadonlySet<string>>(() => new Set())
  const abort = React.useRef<AbortController | null>(null)
  const deliver = React.useRef(onProposals)
  React.useEffect(() => {
    deliver.current = onProposals
  }, [onProposals])

  React.useEffect(
    () => () => {
      abort.current?.abort()
    },
    [],
  )

  const mutation = useMutation({
    mutationFn: async (run: PassRun) => {
      const controller = new AbortController()
      abort.current = controller
      const { signal } = controller
      const capUsd = run.review.capUsd ?? undefined
      setProgress({
        ...START,
        total: run.moduleKeys.length,
        capUsd: capUsd ?? null,
        review: run.review,
      })
      const loop: Loop = {
        projectId,
        run: {
          provider: run.provider,
          locale: run.locale,
          ...(capUsd === undefined ? {} : { capUsd }),
        },
        signal,
        review: run.review,
        renewed: false,
        spentBeforeUsd: 0,
        onRenewed: (renewed, spentBeforeUsd) => {
          setProgress((old) => ({ ...old, review: renewed, spentBeforeUsd }))
        },
      }
      try {
        for (const moduleKey of run.moduleKeys) {
          if (isAborted(signal)) break
          setProgress((old) => ({ ...old, current: moduleKey }))
          const settled = await settleItem(loop, () => passOnce(loop, moduleKey))
          if (settled === null) break
          setProgress((old) => afterPass(old, moduleKey, settled))
          setAnswered((old) => answeredAfter(old, moduleKey, settled.step.action))
          // Each module's rules show as soon as they come back.
          if (settled.outcome.proposals) deliver.current(settled.outcome.proposals)
          if (settled.step.action === 'stop') return
        }
        if (isAborted(signal)) setProgress((old) => ({ ...old, stopped: 'stopped' }))
      } finally {
        abort.current = null
        setProgress((old) => ({ ...old, current: null }))
        await refresh()
      }
    },
  })

  const stop = React.useCallback(() => {
    abort.current?.abort()
  }, [])

  return { run: mutation.mutate, running: mutation.isPending, progress, answered, stop }
}

/** What accepting a proposed rule did: the requirement, and the code links that failed. */
export type AcceptOutcome =
  | { kind: 'created'; requirementId: number; linksFailed: number }
  | { kind: 'full' }
  | { kind: 'failed'; error: unknown }

/**
 * Accepts a proposed rule: `POST /projects/:id/requirements` with its statement, category and
 * priority, then `POST /requirements/:id/code-links` for each of its code keys, one after the
 * other. A link that fails does not undo the requirement: the outcome counts it.
 */
export function useAcceptRule(projectId: number) {
  const save = useSaveRequirement(projectId)
  const addLink = useAddLink(projectId)
  return useMutation({
    // Nothing of a proposal is kept once the mutation settles: never a cache.
    gcTime: 0,
    mutationFn: async (proposal: RuleProposal): Promise<AcceptOutcome> => {
      let requirementId: number
      try {
        // The usual creation: it refreshes the requirements list and the project's counts.
        const created = await save.mutateAsync({
          body: {
            statement: proposal.statement,
            category: proposal.category,
            priority: proposal.priority,
          },
        })
        requirementId = created.requirement.id
      } catch (error) {
        return error instanceof TuyauError && error.status === 409
          ? { kind: 'full' }
          : { kind: 'failed', error }
      }
      let linksFailed = 0
      for (const codeKey of proposal.codeKeys) {
        try {
          await addLink.mutateAsync({ requirementId, codeKey })
        } catch {
          linksFailed += 1
        }
      }
      return { kind: 'created', requirementId, linksFailed }
    },
  })
}
