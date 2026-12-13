// Query and mutation hooks for the adoption of a project's existing views into its architecture
// model (the pattern of src/lib/query.ts): the analysis, which writes nothing, one item at a time
// (create, link, rename in one view), and the link of an architecture. Every write reads the
// analysis, the model, the architectures and the projects again.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { architectureKeys } from '@/lib/architectures'
import { client } from '@/lib/client'
import { modelKeys } from '@/lib/model-keys'
import { projectKeys } from '@/lib/projects'

export type Adoption = Awaited<ReturnType<typeof client.api.model.adoption.show>>
export type AdoptionItemBody = Parameters<typeof client.api.model.adoption.items.store>[0]['body']
export type ArchitectureLink = Awaited<ReturnType<typeof client.api.model.adoption.link>>

/** The analysis of the project's unlinked architectures against its model. */
export function useAdoption(projectId: number) {
  return useQuery({
    queryKey: modelKeys.adoption(projectId),
    queryFn: () => client.api.model.adoption.show({ params: { id: projectId } }),
  })
}

/** After a write: the analysis (under the model's key), the architectures and the projects. */
function useInvalidateAdoption(projectId: number) {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: modelKeys.project(projectId) }),
      queryClient.invalidateQueries({ queryKey: architectureKeys.all }),
      queryClient.invalidateQueries({ queryKey: projectKeys.all }),
    ])
}

/** One item of the analysis: create an element, link a view to one, or rename an id in a view. */
export function useAdoptionItem(projectId: number) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidateAdoption(projectId)
  return useMutation({
    mutationFn: (body: AdoptionItemBody) =>
      client.api.model.adoption.items.store({ params: { id: projectId }, body }),
    onSuccess: ({ adoption }) => {
      // The answer carries the analysis as it reads after the item: shown at once.
      queryClient.setQueryData(modelKeys.adoption(projectId), adoption)
      void invalidate()
    },
  })
}

/** Links an architecture to the project's model: refused (409) while it has collisions. */
export function useLinkArchitecture(projectId: number) {
  const invalidate = useInvalidateAdoption(projectId)
  return useMutation({
    mutationFn: (architectureId: number) =>
      client.api.model.adoption.link({ params: { id: architectureId } }),
    onSettled: invalidate,
  })
}
