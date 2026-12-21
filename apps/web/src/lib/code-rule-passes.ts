// Query and mutation hooks for the rules found in the code without a requirement (behind
// `requirement-verdicts`, with `design-records`, `code-maps` and `code-graph`). A search is a run
// (`ProposeCodeRulesJob`, read through `src/lib/ai-runs.ts`): the owner picks business modules of
// the newest ready map and a cap, the job reads them one after the other in the worker, and what
// it finds is stored by the API until the owner accepts or deletes it. Nothing runs in this page.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as React from 'react'

import { aiRunKeys, codeRuleProposalKeys } from '@/lib/ai-runs'
import { client } from '@/lib/client'
import { designRecordKeys } from '@/lib/design-records'
import type { StoredProvider } from '@/lib/llm-provider'
import { callBody } from '@/lib/llm-provider-body'
import { projectKeys } from '@/lib/projects'
import { jobLaunched } from '@/lib/queue-jobs'
import { type CapProblem, capProblem } from '@/lib/requirement-review'
import { requirementReviewKeys } from '@/lib/requirement-verdicts'
import { useSettled } from '@/lib/use-settled'

export type RuleModules = Awaited<
  ReturnType<typeof client.api.projects.requirementReviews.ruleModules>
>
export type RuleModule = RuleModules['modules'][number]
export type RuleProposal = Awaited<
  ReturnType<typeof client.api.projects.codeRuleProposals.index>
>['data'][number]

/**
 * The business modules of the project's newest ready map, and the most a pass may cost with
 * `provider` and `capUsd` (null: the default cap, which the answer names with its bounds).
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
 * The cap the figures are asked for: the one typed once the answer already shown (kept while a
 * new one loads) says it is within the bounds, else none (the default cap).
 */
function useAskedCap(projectId: number, provider: StoredProvider, cap: number | null) {
  const queryClient = useQueryClient()
  const shown = queryClient
    .getQueriesData<RuleModules>({
      queryKey: [
        ...requirementReviewKeys.all(projectId),
        'rule-modules',
        provider.kind,
        provider.model,
      ],
    })
    .map(([, data]) => data)
    .find((data) => data !== undefined)
  return shown?.priced && capProblem(cap, shown.minCapUsd, shown.maxCapUsd) === null ? cap : null
}

/**
 * The modules and the cap the owner types before a run: the answer names the cap's bounds and its
 * default; the figures are read again for a cap the API accepts once the owner stops typing.
 */
export function useRuleModulesForCap(projectId: number, provider: StoredProvider) {
  const [cap, setCap] = React.useState<number | null>(null)
  const settledCap = useSettled(cap, CAP_SETTLE_MS)
  const modules = useRuleModules(projectId, provider, useAskedCap(projectId, provider, settledCap))
  const data = modules.data
  const priced = data?.priced ?? false
  const capUsd = priced ? (cap ?? data?.defaultCapUsd ?? null) : null
  const problem: CapProblem | null =
    data && priced ? capProblem(capUsd, data.minCapUsd, data.maxCapUsd) : null
  return { modules, capUsd, problem, setCap }
}

/**
 * Starts a run on `moduleKeys` with the browser's provider and the run's cap: the API queues the
 * job and answers the run. A refusal (a run already there, no map to read, a cap below one pass,
 * a provider that cannot be used) is the mutation's error.
 */
export function useStartCodeRuleRun(projectId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (run: {
      moduleKeys: readonly string[]
      provider: StoredProvider
      capUsd: number | undefined
      locale: 'en' | 'fr'
    }) =>
      client.api.projects.codeRuleRuns.store({
        params: { id: projectId },
        body: {
          moduleKeys: [...run.moduleKeys],
          ...callBody(run.provider),
          ...(run.capUsd === undefined ? {} : { capUsd: run.capUsd }),
          locale: run.locale,
        },
      }),
    onSuccess: () => {
      jobLaunched()
    },
    // Refused or not, the runs are read again: 409 means one is there already.
    onSettled: () => queryClient.invalidateQueries({ queryKey: aiRunKeys.all }),
  })
}

/** The rules a run found that wait for the owner, by module. */
export function useCodeRuleProposals(projectId: number) {
  return useQuery({
    queryKey: codeRuleProposalKeys.list(projectId),
    queryFn: async () =>
      (await client.api.projects.codeRuleProposals.index({ params: { id: projectId } })).data,
  })
}

function useRefreshProposals(projectId: number) {
  const queryClient = useQueryClient()
  return React.useCallback(
    () => queryClient.invalidateQueries({ queryKey: codeRuleProposalKeys.list(projectId) }),
    [queryClient, projectId],
  )
}

/**
 * Accepts a stored proposal: the API makes the requirement, links its code keys still in the
 * newest ready map and deletes the proposal, in one write. The requirements, the project's
 * counts, the links, the verdicts' estimate and the design review are read again.
 */
export function useAcceptRuleProposal(projectId: number) {
  const queryClient = useQueryClient()
  const refresh = useRefreshProposals(projectId)
  return useMutation({
    mutationFn: (proposal: Pick<RuleProposal, 'id'>) =>
      client.api.codeRuleProposals.accept({ params: { id: proposal.id } }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: designRecordKeys.requirements(projectId) }),
        // The decisions' key holds the design review too.
        queryClient.invalidateQueries({ queryKey: designRecordKeys.decisions(projectId) }),
        queryClient.invalidateQueries({ queryKey: requirementReviewKeys.all(projectId) }),
        queryClient.invalidateQueries({ queryKey: projectKeys.detail(projectId) }),
      ]),
    // 404: deleted or accepted elsewhere; 409: the project is full. Either way the list is behind.
    onSettled: refresh,
  })
}

/** Deletes one stored proposal. */
export function useDeleteRuleProposal(projectId: number) {
  const onSettled = useRefreshProposals(projectId)
  return useMutation({
    mutationFn: (proposal: Pick<RuleProposal, 'id'>) =>
      client.api.codeRuleProposals.destroy({ params: { id: proposal.id } }),
    onSettled,
  })
}

/** Deletes every stored proposal of the project. */
export function useDeleteAllRuleProposals(projectId: number) {
  const onSettled = useRefreshProposals(projectId)
  return useMutation({
    mutationFn: () =>
      client.api.projects.codeRuleProposals.destroyAll({ params: { id: projectId } }),
    onSettled,
  })
}
