// Query and mutation hooks for a project's architecture model (the pattern of src/lib/query.ts):
// the whole model, an element's sheet, what a deletion or a key change would rewrite, and the
// writes. A write can rewrite the views of the project's linked architectures (a deletion, a key
// change, a relation's new label) and always changes what they show once hydrated, so every write
// reads the architectures again too.
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { architectureKeys } from '@/lib/architectures'
import { client } from '@/lib/client'
import { invalidateGraphNodes } from '@/lib/code-graph-keys'
import { modelKeys } from '@/lib/model-keys'
import { projectKeys } from '@/lib/projects'

export { modelKeys }

export type ProjectModel = Awaited<ReturnType<typeof client.api.model.show>>
export type ModelElement = ProjectModel['elements'][number]
export type ModelRelation = ProjectModel['relations'][number]
export type ElementSheet = Awaited<ReturnType<typeof client.api.model.elements.show>>
export type ElementImpact = Awaited<ReturnType<typeof client.api.model.elements.impact>>
export type RelationImpact = Awaited<ReturnType<typeof client.api.model.relations.impact>>
export type CreateElementBody = Parameters<typeof client.api.model.elements.store>[0]['body']
export type UpdateElementBody = Parameters<typeof client.api.model.elements.update>[0]['body']
export type CreateRelationBody = Parameters<typeof client.api.model.relations.store>[0]['body']

export const projectModelQueryOptions = (projectId: number) =>
  queryOptions({
    queryKey: modelKeys.model(projectId),
    queryFn: () => client.api.model.show({ params: { id: projectId } }),
  })

/** The whole model of a project; `enabled` false while the flag is off or there is no project. */
export function useProjectModel(projectId: number | null, enabled = true) {
  return useQuery({
    ...projectModelQueryOptions(projectId ?? 0),
    enabled: enabled && projectId !== null,
  })
}

/** An element's sheet, for a read outside a component (the editor's drill-down). */
export const elementSheetQueryOptions = (projectId: number, elementId: number) =>
  queryOptions({
    queryKey: modelKeys.element(projectId, elementId),
    queryFn: () => client.api.model.elements.show({ params: { id: projectId, elementId } }),
  })

/** An element's sheet: its relations, parent, children and the views it appears in. */
export function useElementSheet(projectId: number, elementId: number | null) {
  return useQuery({
    ...elementSheetQueryOptions(projectId, elementId ?? 0),
    enabled: elementId !== null,
  })
}

/**
 * What deleting the element takes and which views a key change rewrites; read when asked. Never
 * kept once its dialog closes, so a dialog opened again never shows the answer of the last time.
 */
export function useElementImpact(projectId: number, elementId: number, enabled: boolean) {
  return useQuery({
    queryKey: modelKeys.elementImpact(projectId, elementId),
    queryFn: () => client.api.model.elements.impact({ params: { id: projectId, elementId } }),
    enabled,
    staleTime: 0,
    gcTime: 0,
  })
}

/** The views a relation is drawn in, which its deletion removes it from; never kept either. */
export function useRelationImpact(projectId: number, relationId: number, enabled: boolean) {
  return useQuery({
    queryKey: modelKeys.relationImpact(projectId, relationId),
    queryFn: () => client.api.model.relations.impact({ params: { id: projectId, relationId } }),
    enabled,
    staleTime: 0,
    gcTime: 0,
  })
}

/**
 * After any write: the model, every sheet, the architectures (hydrated) and the projects' counts;
 * with `graphNodes`, the opened code graph nodes too, whose badge says an element's label and key
 * (a rename, a key change, a deletion).
 */
function useInvalidateModel(projectId: number, { graphNodes = false } = {}) {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: modelKeys.project(projectId) }),
      queryClient.invalidateQueries({ queryKey: architectureKeys.all }),
      // Projects show how many elements their model holds.
      queryClient.invalidateQueries({ queryKey: projectKeys.all }),
      ...(graphNodes ? [invalidateGraphNodes(queryClient)] : []),
    ])
}

export function useCreateElement(projectId: number) {
  const invalidate = useInvalidateModel(projectId)
  return useMutation({
    mutationFn: (body: CreateElementBody) =>
      client.api.model.elements.store({ params: { id: projectId }, body }),
    onSuccess: invalidate,
  })
}

export function useUpdateElement(projectId: number) {
  const invalidate = useInvalidateModel(projectId, { graphNodes: true })
  return useMutation({
    mutationFn: ({ elementId, body }: { elementId: number; body: UpdateElementBody }) =>
      client.api.model.elements.update({ params: { id: projectId, elementId }, body }),
    onSuccess: invalidate,
  })
}

/** Writes the new key into every linked view that names the element (`version + 1`). */
export function useChangeElementKey(projectId: number) {
  const invalidate = useInvalidateModel(projectId, { graphNodes: true })
  return useMutation({
    mutationFn: ({ elementId, key }: { elementId: number; key: string }) =>
      client.api.model.elements.keyUpdate({ params: { id: projectId, elementId }, body: { key } }),
    onSuccess: invalidate,
  })
}

/** Removes the element from the model and from every linked view that draws it. */
export function useDeleteElement(projectId: number) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidateModel(projectId, { graphNodes: true })
  return useMutation({
    mutationFn: (elementId: number) =>
      client.api.model.elements.destroy({ params: { id: projectId, elementId } }),
    onSuccess: (_, elementId) => {
      // Its sheet and impact are gone: never read them again, they would only answer 404. The
      // rest is read again without waiting, so the sheet can close at once.
      queryClient.removeQueries({ queryKey: modelKeys.element(projectId, elementId) })
      queryClient.removeQueries({ queryKey: modelKeys.elementImpact(projectId, elementId) })
      void invalidate()
    },
  })
}

export function useCreateRelation(projectId: number) {
  const invalidate = useInvalidateModel(projectId)
  return useMutation({
    mutationFn: (body: CreateRelationBody) =>
      client.api.model.relations.store({ params: { id: projectId }, body }),
    onSuccess: invalidate,
  })
}

/** Removes the relation from the model and from every linked view that draws it. */
export function useDeleteRelation(projectId: number) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidateModel(projectId)
  return useMutation({
    mutationFn: (relationId: number) =>
      client.api.model.relations.destroy({ params: { id: projectId, relationId } }),
    onSuccess: (_, relationId) => {
      queryClient.removeQueries({ queryKey: modelKeys.relationImpact(projectId, relationId) })
      void invalidate()
    },
  })
}

/**
 * Saves a generated view as a view of a linked architecture of the project (`POST
 * /architectures/:id/diagrams` with its content as UML JSON): the create path writes it into the
 * model like any new linked view, which changes nothing the model did not say already.
 */
export function useSaveGeneratedView(projectId: number) {
  const invalidate = useInvalidateModel(projectId)
  return useMutation({
    mutationFn: ({
      architectureId,
      title,
      source,
    }: {
      architectureId: number
      title: string
      /** The view's text and its format (`savedViewSource`). */
      source: { source: string; format: 'mermaid' }
    }) =>
      client.api.architectures.diagrams.store({
        params: { id: architectureId },
        body: { title, ...source },
      }),
    onSuccess: invalidate,
  })
}
