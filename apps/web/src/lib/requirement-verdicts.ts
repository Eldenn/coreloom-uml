// Query and mutation hooks for requirement links to the code and requirement verdicts (behind
// `requirement-verdicts`, with `design-records` and `code-maps`): where a requirement lives in the
// code, then whether the code there holds it, judged by the owner's own model in a run (a job:
// `ai-runs.ts`), which this page starts and then only reads.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as React from 'react'

import { client } from '@/lib/client'
import { designReviewKey } from '@/lib/design-records'
import { useFeature } from '@/lib/feature-flags'
import { MODEL_CALL, type StoredProvider } from '@/lib/llm-provider'
import { callBody } from '@/lib/llm-provider-body'

type LinksBody = Awaited<ReturnType<typeof client.api.projects.requirementCodeLinks.index>>
export type RequirementCodeLink = LinksBody['links'][number]
type VerdictsBody = Awaited<ReturnType<typeof client.api.projects.requirementVerdicts.index>>
export type RequirementVerdict = VerdictsBody['verdicts'][number]
export type ReviewEstimate = Awaited<
  ReturnType<typeof client.api.projects.requirementReviews.estimate>
>
export type LinkProposal = Awaited<
  ReturnType<typeof client.api.requirements.codeLinks.proposals.store>
>

/** What a run judges: `pending` leaves out the requirements whose verdict is current. */
export type VerdictRunScope = 'pending' | 'all'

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
  /** Every project's links, verdicts and estimates. */
  root: ['requirement-verdicts'] as const,
  all: (projectId: number) => ['requirement-verdicts', projectId] as const,
  links: (projectId: number) => [...keys.all(projectId), 'links'] as const,
  verdicts: (projectId: number) => [...keys.all(projectId), 'verdicts'] as const,
  estimate: (projectId: number, provider: StoredProvider | null) =>
    [...keys.all(projectId), 'estimate', provider?.kind ?? null, provider?.model ?? null] as const,
}

/** The project's query keys of links, verdicts and estimates: what a review's write refreshes. */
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
    select: (body) => body.verdicts,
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

/** What a review of `scope` would judge and the most it may cost with `provider` and `capUsd`. */
export function useReviewEstimate(
  projectId: number,
  provider: StoredProvider | null,
  capUsd: number | null,
  scope: VerdictRunScope = 'pending',
) {
  return useQuery({
    queryKey: [...keys.estimate(projectId, provider), capUsd, scope] as const,
    queryFn: () =>
      client.api.projects.requirementReviews.estimate({
        params: { id: projectId },
        query: {
          kind: provider?.kind ?? 'anthropic',
          model: provider?.model ?? '',
          scope,
          ...(capUsd === null ? {} : { capUsd }),
        },
      }),
    enabled: provider !== null,
    // A new cap keeps the figures shown until the new ones arrive.
    placeholderData: keepPreviousData,
  })
}
