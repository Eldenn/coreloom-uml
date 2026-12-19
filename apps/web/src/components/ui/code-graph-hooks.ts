import * as React from 'react'

import type { NodeLook } from '@/components/ui/code-graph-canvas'
import {
  type CodeGraphEdge,
  type GraphIndex,
  pathAsShown,
  pathEdgeIds,
  shortestPath,
  type VisibleGraph,
  type VisibleNode,
} from '@/components/ui/code-graph-model'
import {
  type CodeGraphKind,
  type CodeGraphKinds,
  type CodeGraphStatus,
  type CodeGraphStatuses,
  type CodeGraphTone,
  DEFAULT_CODE_GRAPH_KINDS,
  DefaultKindIcon,
  worstTone,
} from '@/components/ui/code-graph-parts'
import { useCoreloomI18n } from '@/lib/i18n'

/** A kind as shown: its name, icon and shape, from `kinds`, the defaults and the locale. */
interface ResolvedKind {
  label: string
  icon: typeof DefaultKindIcon
  shape: NonNullable<CodeGraphKind['shape']>
}

const DEFAULT_KINDS: CodeGraphKinds = DEFAULT_CODE_GRAPH_KINDS

function useKindResolver(kinds: CodeGraphKinds | undefined) {
  const t = useCoreloomI18n().messages.codeGraph
  return React.useCallback(
    (kind: string): ResolvedKind => {
      const own = kinds?.[kind]
      const base = DEFAULT_KINDS[kind]
      const known: Partial<Record<string, string>> = t.kinds
      return {
        label: own?.label ?? base?.label ?? known[kind] ?? kind,
        icon: own?.icon ?? base?.icon ?? DefaultKindIcon,
        shape: own?.shape ?? base?.shape ?? 'box',
      }
    },
    [kinds, t],
  )
}

/** Each node's worst status tone among itself and what it holds (the colour of a closed group). */
function worstTones(
  index: GraphIndex,
  statuses: CodeGraphStatuses | undefined,
): Map<string, CodeGraphTone> {
  const out = new Map<string, CodeGraphTone>()
  if (!statuses) return out
  const visit = (key: string): CodeGraphTone[] => {
    const own = index.byKey.get(key)?.status
    const tones = (index.children.get(key) ?? []).flatMap(visit)
    const status = own === undefined ? undefined : statuses[own]
    if (status) tones.push(status.tone)
    const worst = worstTone(tones)
    if (worst) out.set(key, worst)
    return worst ? [worst] : []
  }
  for (const root of index.roots) visit(root)
  return out
}

interface LitPath {
  edges: ReadonlySet<string>
  nodes: ReadonlySet<string>
  /** The sentence that says the path (or that there is none); empty without a path. */
  text: string
}

const NO_PATH: LitPath = { edges: new Set(), nodes: new Set(), text: '' }

/** The path between the two keys of `path`, as drawn, and the sentence that announces it. */
function usePath(
  path: readonly [string, string] | null | undefined,
  edges: readonly CodeGraphEdge[],
  graph: VisibleGraph,
  labelOf: (key: string) => string,
): LitPath {
  const t = useCoreloomI18n().messages.codeGraph
  return React.useMemo(() => {
    if (!path) return NO_PATH
    const [from, to] = path
    const found = shortestPath(edges, from, to)
    if (!found) return { ...NO_PATH, text: t.noPath(labelOf(from), labelOf(to)) }
    const shown = pathAsShown(found.keys, graph.shownAs)
    const names = found.keys.map(labelOf).join(' → ')
    return {
      edges: pathEdgeIds(shown, graph),
      nodes: new Set(shown),
      text: found.directed ? t.path(names) : t.pathAnyDirection(names),
    }
  }, [path, edges, graph, labelOf, t])
}

/** Whether a drawn node fades: outside the focus, or off the lit path. */
function useDim(neighbours: ReadonlySet<string> | null, lit: LitPath) {
  return React.useCallback(
    (key: string) =>
      (neighbours !== null && !neighbours.has(key)) || (lit.nodes.size > 0 && !lit.nodes.has(key)),
    [neighbours, lit],
  )
}

interface LookInput {
  graph: VisibleGraph
  index: GraphIndex
  kindOf: (kind: string) => ResolvedKind
  statusOf: (key: string) => CodeGraphStatus | undefined
  statuses: CodeGraphStatuses | undefined
  /** Tones of closed groups, when the status layer is on. */
  tones: ReadonlyMap<string, CodeGraphTone> | null
  selected: string | null
  dim: (key: string) => boolean
  lit: LitPath
}

/** The name of the first status with `tone` (what a closed group's colour stands for). */
function labelOfTone(statuses: CodeGraphStatuses | undefined, tone: CodeGraphTone) {
  return Object.values(statuses ?? {}).find((s) => s?.tone === tone)?.label
}

/** How many nodes a closed group holds; null for a node that isn't a closed group. */
function hiddenInside(visible: VisibleNode | undefined): number | null {
  return visible?.group && !visible.expanded ? visible.hidden : null
}

/** The parts of an accessible name that are there, joined by commas. */
function joinName(parts: readonly (string | false | undefined)[]): string {
  return parts.filter((part): part is string => Boolean(part)).join(', ')
}

/** How each drawn node looks, and the name screen readers read for it. */
function useNodeLook({
  graph,
  index,
  kindOf,
  statusOf,
  statuses,
  tones,
  selected,
  dim,
  lit,
}: LookInput) {
  const t = useCoreloomI18n().messages.codeGraph
  const byKey = React.useMemo(() => new Map(graph.nodes.map((n) => [n.key, n])), [graph])
  const links = React.useMemo(() => {
    const counts = new Map<string, number>()
    for (const e of graph.edges) {
      counts.set(e.from, (counts.get(e.from) ?? 0) + 1)
      counts.set(e.to, (counts.get(e.to) ?? 0) + 1)
    }
    return counts
  }, [graph])
  return React.useCallback(
    (key: string): NodeLook => {
      const node = index.byKey.get(key)
      const kind = kindOf(node?.kind ?? '')
      const status = statusOf(key)
      const hidden = hiddenInside(byKey.get(key))
      const tone = hidden === null ? undefined : tones?.get(key)
      const name = joinName([
        node?.label ?? key,
        kind.label,
        status && t.status(status.label),
        !status && tone && t.worst(labelOfTone(statuses, tone) ?? tone),
        hidden !== null && t.holds(hidden),
        node?.badge,
        t.links(links.get(key) ?? 0),
      ])
      return {
        kindLabel: kind.label,
        icon: kind.icon,
        shape: kind.shape,
        status,
        tone,
        name,
        selected: selected === key,
        dimmed: dim(key),
        onPath: lit.nodes.has(key),
      }
    },
    [byKey, index, kindOf, statusOf, statuses, tones, selected, dim, lit, links, t],
  )
}

export {
  type LitPath,
  type ResolvedKind,
  useDim,
  useKindResolver,
  useNodeLook,
  usePath,
  worstTones,
}
