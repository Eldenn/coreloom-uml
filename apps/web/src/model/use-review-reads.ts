// What a proposal's card reads besides the proposal itself: the project's model (to name the
// elements by their label), its views (their titles, the preview of a view operation) and the
// repository the project follows (where a coding agent's evidence opens; a code map's proposal
// names its own map's repository).
import type { ArchitectureModel } from '@coreloom-uml/uml'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import * as React from 'react'

import {
  elementNamer,
  type OperationContext,
  type Proposal,
  VIEW_OPS,
} from '@/lib/architecture-proposals'
import { type ArchitectureDetail, architectureKeys } from '@/lib/architectures'
import { useFeature } from '@/lib/feature-flags'
import { useGithubFollow } from '@/lib/github'
import { useT } from '@/lib/locale'
import { useProjectModel } from '@/lib/model'
import { type ProjectDiagram, useProjectDiagrams } from '@/lib/project-diagrams'
import { toArchitectureModel } from '@/model/generated-views'

export interface ReviewReads {
  model: ArchitectureModel
  diagrams: ReadonlyMap<number, ProjectDiagram>
  context: (proposal: Proposal) => OperationContext
}

const EMPTY_MODEL: ArchitectureModel = { elements: [], relations: [] }

/** Whether the proposals have a pending view operation: only then are the views read. */
export const hasPendingViewOps = (proposals: readonly Proposal[]) =>
  proposals.some((proposal) =>
    proposal.items.some((item) => item.status === 'pending' && VIEW_OPS.has(item.op)),
  )

/**
 * The titles of the views whose architecture this browser has already read (an architecture's
 * page, the review's own reads): what a card names a view by when the review does not read every
 * architecture of the project (the history).
 */
function cachedViewTitles(
  queryClient: QueryClient,
  viewRef: (architecture: string, view: string) => string,
): Map<number, string> {
  const titles = new Map<number, string>()
  const details = queryClient.getQueriesData<ArchitectureDetail>({
    queryKey: [...architectureKeys.all, 'detail'],
  })
  for (const [, architecture] of details) {
    if (!architecture) continue
    for (const diagram of architecture.diagrams)
      titles.set(diagram.id, viewRef(architecture.title, diagram.title))
  }
  return titles
}

/**
 * The reads of the project's cards. With `withViews`, every architecture of the project is read
 * (a pending view operation's title and preview); without, a view is named from what this browser
 * already read, else by its id.
 */
export function useReviewReads(projectId: number, withViews: boolean): ReviewReads {
  const messages = useT()
  const queryClient = useQueryClient()
  const codeMaps = useFeature('code-maps')
  const model = useProjectModel(projectId)
  // The followed repository is a code maps' route: not asked while they are off.
  const follow = useGithubFollow(projectId, codeMaps)
  const diagrams = useProjectDiagrams(projectId, withViews)
  const read = React.useMemo(
    () => (model.data ? toArchitectureModel(model.data) : EMPTY_MODEL),
    [model.data],
  )
  const byId = React.useMemo(
    () => new Map(withViews ? diagrams.diagrams.map((diagram) => [diagram.id, diagram]) : []),
    [withViews, diagrams.diagrams],
  )
  const name = elementNamer(read)
  const viewTitle = (viewId: number) => {
    const diagram = byId.get(viewId)
    if (diagram) return messages.model.viewRef(diagram.architecture, diagram.title)
    const cached = cachedViewTitles(queryClient, messages.model.viewRef).get(viewId)
    return cached ?? messages.proposals.unknownView(viewId)
  }
  return {
    model: read,
    diagrams: byId,
    context: (proposal) => ({
      items: proposal.items,
      proposalStatus: proposal.status,
      name: (key) => {
        // An element the proposal itself creates is named by its proposed label.
        const label = name(key)
        if (label !== key) return label
        const created = proposal.items.find(
          (item) => item.change.op === 'create_element' && item.change.key === key,
        )
        return created?.change.op === 'create_element' ? created.change.label : key
      },
      viewTitle,
      follow: follow.data ?? null,
      source: proposal,
      t: messages.proposals,
      tm: messages.model,
    }),
  }
}
