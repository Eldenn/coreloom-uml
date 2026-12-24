// Query and mutation hooks for a project's requirements and decisions (behind `design-records`):
// what its architecture has to hold, and the decisions taken to hold it. A project holds at most
// 500 requirements and 100 decisions, so both lists are read whole.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as React from 'react'

import { proposalKeys } from '@/lib/architecture-proposals'
import { client, TuyauError } from '@/lib/client'
import { REQUIREMENT_CATEGORIES } from '@/lib/design-views'
import { MODEL_CALL, type StoredProvider } from '@/lib/llm-provider'
import { callBody } from '@/lib/llm-provider-body'
import { projectKeys } from '@/lib/projects'
import { requirementReviewKeys } from '@/lib/requirement-verdict-keys'

export type Requirement = Awaited<
  ReturnType<typeof client.api.projects.requirements.store>
>['requirement']
export type Decision = Awaited<ReturnType<typeof client.api.projects.decisions.store>>['decision']
type RequirementBody = Parameters<typeof client.api.projects.requirements.store>[0]['body']
type DecisionBody = Parameters<typeof client.api.projects.decisions.store>[0]['body']

/** The categories a form offers: `functional` with the flag, or when the one edited has it. */
export function offeredCategories(
  functionalOffered: boolean,
  current?: Requirement['category'],
): Requirement['category'][] {
  return REQUIREMENT_CATEGORIES.filter(
    (category) => category !== 'functional' || functionalOffered || current === 'functional',
  )
}

/** Same limits as the API (`requirement.ts` and `decision.ts` constants). */
export const DESIGN_LIMITS = {
  statement: 500,
  measure: 300,
  title: 160,
  text: 4000,
  optionName: 120,
  optionText: 1000,
  options: 5,
  /** Parts of views one decision names. */
  parts: 50,
  /** Requirements one project holds (`REQUIREMENT_LIMITS.perProject`). */
  requirementsPerProject: 500,
} as const

const keys = {
  requirements: (projectId: number) => ['requirements', projectId] as const,
  /** Every project's decisions and design review. */
  allDecisions: ['decisions'] as const,
  decisions: (projectId: number) => ['decisions', projectId] as const,
}
/** The records' query keys, for the writes of other domains that create one. */
export const designRecordKeys = keys

/** The most rows one page of the API holds. */
const PAGE_SIZE = 100

/** Every requirement of the project: the first page, then the others together. */
export function useRequirements(projectId: number, enabled = true) {
  return useQuery({
    queryKey: keys.requirements(projectId),
    queryFn: async () => {
      const read = (page: number) =>
        client.api.projects.requirements.index({
          params: { id: projectId },
          query: { page, perPage: PAGE_SIZE },
        })
      const first = await read(1)
      // At most 4 more: `DESIGN_LIMITS.requirementsPerProject` rows in pages of 100.
      const others = await Promise.all(
        Array.from({ length: first.meta.lastPage - 1 }, (_, index) => read(index + 2)),
      )
      return [first, ...others].flatMap((page) => page.data)
    },
    enabled,
  })
}

export function useDecisions(projectId: number) {
  return useQuery({
    queryKey: keys.decisions(projectId),
    queryFn: async () =>
      (
        await client.api.projects.decisions.index({
          params: { id: projectId },
          query: { perPage: PAGE_SIZE },
        })
      ).data,
  })
}

export type DesignReview = Awaited<ReturnType<typeof client.api.projects.designReview.show>>
export type DesignFinding = DesignReview['findings'][number]
export type DesignModelFinding = DesignReview['modelFindings'][number]

const reviewKey = (projectId: number) => [...keys.decisions(projectId), 'review'] as const
/** The design review's query key, for the writes of other domains that change what it says. */
export const designReviewKey = reviewKey

/**
 * What the records say against themselves, and what the owner's model found in the views; read
 * again with the decisions after any write.
 */
export function useDesignReview(projectId: number) {
  return useQuery({
    queryKey: reviewKey(projectId),
    queryFn: () => client.api.projects.designReview.show({ params: { id: projectId } }),
  })
}

/**
 * Reviews architectures with the owner's model, one call after the other; a failure stops the
 * run, so a wrong key is not repeated for each. `current` is the architecture being read.
 */
export function useModelDesignReview(projectId: number) {
  const queryClient = useQueryClient()
  const [current, setCurrent] = React.useState<number | null>(null)
  const mutation = useMutation({
    mutationFn: async ({
      provider,
      architectureIds,
      locale,
    }: {
      provider: StoredProvider
      architectureIds: readonly number[]
      locale: 'en' | 'fr'
    }) => {
      for (const id of architectureIds) {
        setCurrent(id)
        await client.api.architectures.designReview.store({
          params: { id },
          body: { ...callBody(provider), locale },
          ...MODEL_CALL,
        })
      }
    },
    onSettled: () => {
      setCurrent(null)
      return queryClient.invalidateQueries({ queryKey: reviewKey(projectId) })
    },
  })
  return { ...mutation, current }
}

/** Marks a finding of the model done, dismissed or open again. */
export function useResolveDesignFinding(projectId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      resolution,
    }: {
      id: number
      resolution: DesignModelFinding['resolution']
    }) => client.api.designFindings.update({ params: { id }, body: { resolution } }),
    onSuccess: ({ finding }) => {
      queryClient.setQueryData<DesignReview>(
        reviewKey(projectId),
        (old) =>
          old && {
            ...old,
            modelFindings: old.modelFindings.map((item) =>
              item.id === finding.id ? finding : item,
            ),
          },
      )
    },
  })
}

/**
 * After a write: the list, the project's counts and, for a requirement, the decisions' links, its
 * verdict (gone with it, stale once its statement or its measure changes) and what can be judged.
 */
export function useRefreshDesignRecords(projectId: number) {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.requirements(projectId) }),
      queryClient.invalidateQueries({ queryKey: keys.decisions(projectId) }),
      queryClient.invalidateQueries({ queryKey: requirementReviewKeys.all(projectId) }),
      queryClient.invalidateQueries({ queryKey: projectKeys.detail(projectId) }),
      // The Model tab's counter counts the coding agents' decisions waiting.
      queryClient.invalidateQueries({ queryKey: proposalKeys.count(projectId) }),
    ])
}

/** Creates a requirement, or changes the one with `id`. */
export function useSaveRequirement(projectId: number) {
  const onSuccess = useRefreshDesignRecords(projectId)
  return useMutation({
    mutationFn: ({ id, body }: { id?: number; body: RequirementBody }) =>
      id === undefined
        ? client.api.projects.requirements.store({ params: { id: projectId }, body })
        : client.api.requirements.update({ params: { id }, body }),
    onSuccess,
    // 409: the project is full, so the list is behind; read it again.
    onError: (error) => (error instanceof TuyauError && error.status === 409 ? onSuccess() : null),
  })
}

export function useDeleteRequirement(projectId: number) {
  const onSuccess = useRefreshDesignRecords(projectId)
  return useMutation({
    mutationFn: (id: number) => client.api.requirements.destroy({ params: { id } }),
    onSuccess,
  })
}

/** One part of a document, as `POST /projects/:id/requirements/extractions` takes it. */
export interface DocumentPart {
  text: string
  /** From 0, below `parts`. */
  part: number
  parts: number
  documentName: string | null
}

/**
 * `POST /projects/:id/requirements/extractions`: the owner's model proposes the requirements one
 * part of a document states; nothing is stored. A mutation, so the text never reaches the query
 * cache, and dropped from the mutation cache as soon as the dialog lets it go (`gcTime: 0`).
 * `signal` aborts the request in flight.
 */
export function useExtractRequirements(projectId: number) {
  return useMutation({
    mutationFn: ({
      provider,
      signal,
      ...part
    }: DocumentPart & { provider: StoredProvider; signal: AbortSignal }) =>
      client.api.projects.requirements.extractions.store({
        params: { id: projectId },
        body: { ...callBody(provider), ...part },
        signal,
        ...MODEL_CALL,
      }),
    gcTime: 0,
  })
}

/** Creates a decision, or changes the one with `id`. */
export function useSaveDecision(projectId: number) {
  const onSuccess = useRefreshDesignRecords(projectId)
  return useMutation({
    mutationFn: ({ id, body }: { id?: number; body: DecisionBody }) =>
      id === undefined
        ? client.api.projects.decisions.store({ params: { id: projectId }, body })
        : client.api.decisions.update({ params: { id }, body }),
    onSuccess,
  })
}

/** Whether a decision is a coding agent's proposal still waiting for the owner's review. */
export const awaitsReview = (decision: Decision) =>
  decision.origin === 'agent' && decision.status === 'proposed'

/** Keeps a coding agent's proposal: it becomes the owner's and counts from then on. */
export function useKeepDecision(projectId: number) {
  const onSuccess = useRefreshDesignRecords(projectId)
  return useMutation({
    mutationFn: (id: number) =>
      client.api.decisions.update({ params: { id }, body: { origin: 'owner' } }),
    onSuccess,
  })
}

export function useDeleteDecision(projectId: number) {
  const onSuccess = useRefreshDesignRecords(projectId)
  return useMutation({
    mutationFn: (id: number) => client.api.decisions.destroy({ params: { id } }),
    onSuccess,
  })
}
