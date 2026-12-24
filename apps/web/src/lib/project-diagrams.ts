// Every diagram of a project, read through its architectures, for the code tab's pickers; and the
// names of a diagram's elements, whatever its kind.
import type { UmlSpec } from '@coreloom-uml/uml'
import { useQueries, useQueryClient } from '@tanstack/react-query'

import { architectureKeys, architectureQueryOptions, useArchitectures } from '@/lib/architectures'

export interface ProjectDiagram {
  id: number
  title: string
  kind: string
  architecture: string
  architectureId: number
  content: UmlSpec | null
}

/** The diagrams as one list being read, for what shows its loading, its error and a retry. */
export interface DiagramList {
  /** Undefined until every architecture is read; kept through a failed refresh. */
  data: readonly ProjectDiagram[] | undefined
  isError: boolean
  refetch: () => void
}

/** Every diagram of the project, by architecture, for the picker; nothing read while `enabled` is false. */
export function useProjectDiagrams(projectId: number, enabled = true) {
  const queryClient = useQueryClient()
  const architectures = useArchitectures(projectId, '', enabled)
  const ids = architectures.data?.data.map((architecture) => architecture.id) ?? []
  const details = useQueries({
    queries: ids.map((id) => architectureQueryOptions(id)),
    combine: (results) => ({
      pending: results.some((result) => result.isPending),
      failed: results.some((result) => result.isError),
      read: results.every((result) => result.data !== undefined),
      failedIds: ids.filter((_, index) => results[index]?.isError),
      diagrams: results.flatMap((result, index): ProjectDiagram[] =>
        (result.data?.diagrams ?? []).map((diagram) => ({
          id: diagram.id,
          title: diagram.title,
          kind: diagram.kind,
          architecture: result.data?.title ?? '',
          architectureId: ids[index],
          content: diagram.content,
        })),
      ),
    }),
  })
  const failed = architectures.isError || details.failed
  /** The architectures' list, and each architecture that could not be read. */
  const refetch = () => {
    void architectures.refetch()
    for (const id of details.failedIds)
      void queryClient.refetchQueries({ queryKey: architectureKeys.detail(id), exact: true })
  }
  const list: DiagramList = {
    data: architectures.data && details.read ? details.diagrams : undefined,
    isError: failed,
    refetch,
  }
  return {
    pending: architectures.isPending || details.pending,
    failed,
    diagrams: details.diagrams,
    refetch,
    list,
  }
}

/** Element ids to their names, from whatever lists the diagram kind has. */
export function elementNames(spec: UmlSpec | null): Map<string, string> {
  const names = new Map<string, string>()
  if (!spec) return names
  for (const value of Object.values(spec)) {
    if (!Array.isArray(value)) continue
    for (const item of value as unknown[]) {
      if (typeof item !== 'object' || item === null || !('id' in item)) continue
      const { id } = item
      if (typeof id !== 'string') continue
      const label = 'label' in item ? item.label : undefined
      names.set(id, typeof label === 'string' && label ? label : id)
    }
  }
  return names
}
