// What a proposal's card reads besides the proposal itself: the project's model (to name the
// elements by their label), its views (their titles, the preview of a view operation) and the
// repository the project follows (the evidence's links, built from it alone).
import type { ArchitectureModel } from '@coreloom-uml/uml'
import * as React from 'react'

import {
  elementNamer,
  type OperationContext,
  type Proposal,
  VIEW_OPS,
} from '@/lib/architecture-proposals'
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

/** Whether the proposals name a view (its title, a preview): only then are the views read. */
export const hasViewOps = (proposals: readonly Proposal[], pendingOnly: boolean) =>
  proposals.some((proposal) =>
    proposal.items.some(
      (item) => (!pendingOnly || item.status === 'pending') && VIEW_OPS.has(item.op),
    ),
  )

/** The reads of the project's cards; its views only when `withViews` (every architecture). */
export function useReviewReads(projectId: number, withViews: boolean): ReviewReads {
  const messages = useT()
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
    return diagram
      ? messages.model.viewRef(diagram.architecture, diagram.title)
      : messages.proposals.unknownView(viewId)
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
      commitSha: proposal.commitSha,
      t: messages.proposals,
      tm: messages.model,
    }),
  }
}
