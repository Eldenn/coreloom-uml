// The data of the Code tab's specification layer (behind `requirement-verdicts` and
// `design-records`, on top of `code-maps` and `code-graph`, which the tab itself needs): the
// project's requirements joined with their code links and current verdicts, the layer over the
// graph as drawn, and the requirement shown on it. The rules are pure, in `src/lib/spec-layer.ts`.
import * as React from 'react'

import type { CodeGraphNode, CodeGraphStatuses } from '@/components/ui/code-graph'
import type { GraphEntry } from '@/lib/code-graph-view'
import { type Requirement, useRequirements } from '@/lib/design-records'
import { useFeature } from '@/lib/feature-flags'
import { useT } from '@/lib/locale'
import {
  type RequirementCodeLink,
  type RequirementVerdict,
  useRequirementLinks,
  useRequirementVerdicts,
} from '@/lib/requirement-verdicts'
import {
  type Coverage,
  COVERAGE_TONE,
  coverageStatus,
  decorateNodes,
  FOCUS_HOLDS,
  FOCUS_IN,
  type LayerNode,
  requirementCoverage,
  type RequirementFocus,
  requirementFocus,
  type SpecLayer,
  specLayer,
} from '@/lib/spec-layer'

/** The heading of the requirement shown: it takes the focus after a frame, when the graph had none. */
export const SELECTED_HEADING_ID = 'spec-selected-title'

/** Whether the layer is offered: the tab already needs `code-maps` and `code-graph`. */
export function useSpecLayerEnabled(): boolean {
  const verdicts = useFeature('requirement-verdicts')
  const designRecords = useFeature('design-records')
  return verdicts && designRecords
}

/** A requirement as the layer shows it. */
export interface SpecRequirement {
  requirement: Requirement
  coverage: Coverage
  verdict: RequirementVerdict | undefined
  links: RequirementCodeLink[]
}

/** The requirements, their links and their verdicts, joined; null until all three are read. */
function useSpecRequirements(projectId: number, enabled: boolean) {
  const requirements = useRequirements(projectId, enabled)
  const links = useRequirementLinks(projectId, enabled)
  const verdicts = useRequirementVerdicts(projectId, enabled)
  const data = React.useMemo((): SpecRequirement[] | null => {
    if (!requirements.data || !links.data || !verdicts.data) return null
    return requirements.data.map((requirement) => {
      const mine = links.data.links.filter((link) => link.requirementId === requirement.id)
      const verdict = verdicts.data.verdicts.find((item) => item.requirementId === requirement.id)
      return { requirement, coverage: requirementCoverage(mine, verdict), verdict, links: mine }
    })
  }, [requirements.data, links.data, verdicts.data])
  const failed = requirements.isError || links.isError || verdicts.isError
  const retry = () => {
    for (const query of [requirements, links, verdicts]) if (query.isError) void query.refetch()
  }
  return { data, failed, retry }
}

/** The status layer's statuses: the states on the whole graph, or in / holds for one requirement. */
function useStatuses(selected: SpecRequirement | undefined): CodeGraphStatuses {
  const t = useT().specLayer
  return React.useMemo(() => {
    if (selected)
      return {
        [FOCUS_IN]: { label: t.focusIn, tone: COVERAGE_TONE[selected.coverage] },
        [FOCUS_HOLDS]: { label: t.focusHolds, tone: 'info' },
      }
    return Object.fromEntries(
      (Object.keys(COVERAGE_TONE) as Coverage[]).map((coverage) => [
        coverageStatus(coverage),
        { label: t.states[coverage], tone: COVERAGE_TONE[coverage] },
      ]),
    )
  }, [selected, t])
}

/** The drawn graph as the layer reads it: keys, groups, and the folders nodes stand for. */
function layerNodes(nodes: readonly CodeGraphNode[], entries: ReadonlyMap<string, GraphEntry>) {
  return nodes.map((node): LayerNode => ({
    key: node.key,
    parent: node.parent,
    folder: entries.get(node.key)?.node?.path,
  }))
}

export interface SpecGraph {
  /** Off, or still reading, or failed: the graph is drawn without the layer. */
  ready: boolean
  failed: boolean
  retry: () => void
  requirements: SpecRequirement[]
  layer: SpecLayer | null
  selected: SpecRequirement | undefined
  focus: RequirementFocus | null
  /** Where another requirement sits in the graph as drawn (to choose it without a remount). */
  focusOf: (requirementId: number) => RequirementFocus | null
  /** The nodes with their status and badge (the drawn ones as they are while not ready). */
  nodes: CodeGraphNode[]
  statuses: CodeGraphStatuses | undefined
}

const NO_REQUIREMENTS: SpecRequirement[] = []

/** The layer over the graph as drawn, and the requirement shown on it (`requirementId`). */
export function useSpecGraph({
  projectId,
  enabled,
  nodes,
  entries,
  requirementId,
}: {
  projectId: number
  enabled: boolean
  nodes: CodeGraphNode[]
  entries: ReadonlyMap<string, GraphEntry>
  requirementId: number | null
}): SpecGraph {
  const t = useT().specLayer
  const { data, failed, retry } = useSpecRequirements(projectId, enabled)
  const graphNodes = React.useMemo(() => layerNodes(nodes, entries), [nodes, entries])
  const layer = React.useMemo(
    () =>
      data
        ? specLayer(
            graphNodes,
            data.map((item) => ({
              id: item.requirement.id,
              coverage: item.coverage,
              links: item.links,
            })),
          )
        : null,
    [data, graphNodes],
  )
  const selected = data?.find((item) => item.requirement.id === requirementId)
  const focus = React.useMemo(
    () => (layer && selected ? requirementFocus(graphNodes, layer, selected.requirement.id) : null),
    [layer, selected, graphNodes],
  )
  const statuses = useStatuses(selected)
  const decorated = React.useMemo(() => {
    if (!layer) return nodes
    const shown = focus
      ? { targets: new Set(focus.targets), holders: new Set(focus.holders) }
      : null
    return decorateNodes(nodes, layer, shown, (state) => t.states[state])
  }, [nodes, layer, focus, t])
  return {
    ready: enabled && data !== null,
    failed: enabled && failed,
    retry,
    requirements: data ?? NO_REQUIREMENTS,
    layer,
    selected,
    focus,
    focusOf: (id) => (layer ? requirementFocus(graphNodes, layer, id) : null),
    nodes: decorated,
    statuses: layer ? statuses : undefined,
  }
}
