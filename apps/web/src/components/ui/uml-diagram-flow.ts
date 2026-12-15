// Coreloom UI — UmlDiagram flow. Turns the neutral graph of a diagram (uml-graph.ts) and its
// laid-out boxes into React Flow's nodes and edges, with what a screen reader says for each, and
// reads React Flow's changes back as positions and a selection. UmlDiagram uses them.
import type { EdgeChange, NodeChange } from '@xyflow/react'

import {
  ANNOTATION_RING,
  type AnnotationLayer,
  annotationText,
} from '@/components/ui/uml-diagram-annotations'
import type { DeltaLayer } from '@/components/ui/uml-diagram-delta'
import {
  type DiagramFlowEdge,
  type DiagramFlowNode,
  edgeText,
  FOLDER_TAB,
  nodeLabel,
} from '@/components/ui/uml-diagram-parts'
import type { Messages } from '@/lib/i18n'
import type { UmlLayout } from '@/lib/uml'
import type { UmlSelection } from '@/lib/uml-edit'
import {
  type DiagramEdge,
  type DiagramGraph,
  type DiagramNode,
  relationIndexOf,
} from '@/lib/uml-graph'
import { type LayoutBox, regionLines } from '@/lib/uml-layout'
import { labelSize, type RouteBox, routeEdges } from '@/lib/uml-route'
import { cn } from '@/lib/utils'

type DiagramText = Messages['diagram']

/** Frames before what they hold: React Flow needs a parent before its children. */
function byDepth(nodes: readonly DiagramNode[]): DiagramNode[] {
  const parent = new Map(nodes.map((n) => [n.id, n.parent]))
  const depth = (id: string) => {
    let d = 0
    let p = parent.get(id)
    while (p && d < 50) {
      d++
      p = parent.get(p)
    }
    return d
  }
  return [...nodes].sort((a, b) => depth(a.id) - depth(b.id))
}

const NODE_TYPE = {
  box: 'box',
  rounded: 'box',
  person: 'box',
  note: 'box',
  start: 'pseudo',
  end: 'pseudo',
  choice: 'pseudo',
  bar: 'pseudo',
  frame: 'frame',
  actor: 'actor',
  ellipse: 'ellipse',
  decision: 'decision',
  flowEnd: 'pseudo',
  node3d: 'box',
  lollipop: 'lollipop',
  port: 'port',
  folder: 'folder',
} as const

function flowNodes(input: {
  graph: DiagramGraph
  boxes: Map<string, LayoutBox>
  editable: boolean
  connectable: boolean
  selected: ReadonlySet<string>
  /** Boxes pointed out (see `UmlDiagramProps.highlighted`): an outline around the selection ring. */
  highlighted?: readonly string[] | undefined
  /** An image is being made: nothing is drawn as pointed out. */
  exporting?: boolean
  /** The statuses laid over the elements; each is said after the element's own words. */
  layer?: AnnotationLayer
  /** What changed about each element; said after its words, before its status. */
  delta?: DeltaLayer
  /** Elements linked to the app's model: each has its mark, said after its change. */
  linked?: readonly string[] | undefined
  t: DiagramText
}): DiagramFlowNode[] {
  const { graph, boxes, editable, connectable, selected, highlighted, exporting, layer, delta, t } =
    input
  const lines = regionLines(graph.nodes, boxes, graph.direction)
  const pointedOut = new Set(exporting ? [] : highlighted)
  const linked = new Set(exporting ? [] : input.linked)
  return byDepth(graph.nodes).map((node) => {
    const box = boxes.get(node.id) ?? { x: 0, y: 0, width: node.width, height: node.height }
    const annotation = layer?.marks.get(node.id)
    const change = delta?.elements.get(node.id)
    const regions = lines.get(node.id)
    const pointed = pointedOut.has(node.id)
    const shared = linked.has(node.id)
    // The outline is only seen: the words say it too.
    const own = pointed ? t.highlighted(nodeLabel(node, t)) : nodeLabel(node, t)
    const changed = change && delta ? delta.t.described(own, delta.t.change[change]) : own
    const label = shared ? t.model.described(changed) : changed
    return {
      id: node.id,
      type: NODE_TYPE[node.shape],
      position: { x: box.x, y: box.y },
      width: box.width,
      height: box.height,
      // The size is known: without it React Flow forgets where each box's handles are on every
      // render and drops its lines until it measures the box again, so they blink while dragging.
      measured: { width: box.width, height: box.height },
      style: { width: box.width, height: box.height },
      ...(node.parent && boxes.has(node.parent) ? { parentId: node.parent } : {}),
      data: {
        node,
        connectable,
        annotation,
        delta: change,
        linked: shared,
        ...(regions ? { regions } : {}),
      },
      ariaLabel:
        annotation && layer ? layer.t.described(label, annotationText(annotation, layer.t)) : label,
      draggable: editable,
      selected: selected.has(node.id),
      className: cn(
        'rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring [&.selected]:ring-2 [&.selected]:ring-primary',
        annotation && ANNOTATION_RING[annotation.status],
        // Outside the rings, so a box can be selected or annotated and pointed out at once.
        pointed && 'outline-[3px] outline-offset-4 outline-success outline-solid',
      ),
    }
  })
}

/** "Duck inherits from Animal: label, one to many" — what a line says, in words. */
function edgeLabel(edge: DiagramEdge, names: Map<string, string>, t: DiagramText): string {
  const name = (id: string) => names.get(id) ?? id
  let text = t.relations[edge.relation](name(edge.from), name(edge.to))
  if (edge.label) text = t.labelled(text, edge.label.replace(/\n/g, ' '))
  if (edge.cardinality) {
    text += `, ${t.cardinalities(t.cardinality[edge.cardinality[0]], t.cardinality[edge.cardinality[1]])}`
  }
  const ends = [edge.sourceLabel, edge.targetLabel].filter(Boolean)
  if (ends.length) text += ` (${ends.join(' – ')})`
  if (edge.technology) text += `, ${edge.technology}`
  return text
}

/** Each box where it is drawn: its place in its frame, added to its frame's own. */
function drawnBoxes(graph: DiagramGraph, boxes: Map<string, LayoutBox>): RouteBox[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const origin = (id: string | undefined, depth = 0): { x: number; y: number } => {
    const box = id === undefined ? undefined : boxes.get(id)
    if (!box || depth > 50) return { x: 0, y: 0 }
    const outer = origin(byId.get(id ?? '')?.parent, depth + 1)
    return { x: outer.x + box.x, y: outer.y + box.y }
  }
  return graph.nodes.flatMap((node) => {
    const box = boxes.get(node.id)
    if (!box) return []
    const parent = node.parent !== undefined && boxes.has(node.parent) ? node.parent : undefined
    // Lines stop at a folder's body, below its tab.
    const tab = node.role === 'package' ? FOLDER_TAB : 0
    const { x, y } = origin(node.id)
    return [
      {
        id: node.id,
        x,
        y: y + tab,
        width: box.width,
        height: box.height - tab,
        ...(parent === undefined ? {} : { parent }),
      },
    ]
  })
}

function flowEdges(input: {
  graph: DiagramGraph
  /** Where the boxes are: every line is routed round them. */
  boxes: Map<string, LayoutBox>
  markers: string
  selected: ReadonlySet<number>
  /** What changed about each relation, by its index; said after the line's words. */
  delta?: DeltaLayer
  t: DiagramText
}): DiagramFlowEdge[] {
  const { graph, boxes, markers, selected, delta, t } = input
  const names = new Map(graph.nodes.map((n) => [n.id, n.title || t.roles[n.role]]))
  const valid = graph.edges.filter((e) => names.has(e.source) && names.has(e.target))
  const routes = routeEdges(
    drawnBoxes(graph, boxes),
    valid.map((edge) => {
      const text = edgeText(edge)
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        ...(text ? { label: labelSize(text) } : {}),
      }
    }),
  )
  return valid.map((edge) => {
    const index = relationIndexOf(edge.id)
    const route = routes.get(edge.id)
    const change = index === null ? undefined : delta?.relations.get(index)
    const label = edgeLabel(edge, names, t)
    return {
      id: edge.id,
      selected: index !== null && selected.has(index),
      source: edge.source,
      target: edge.target,
      type: 'uml',
      data: { edge, markers, delta: change, ...(route ? { route } : {}) },
      ariaLabel: change && delta ? delta.t.described(label, delta.t.change[change]) : label,
    }
  })
}

/** Positions after React Flow's moves; null when nothing moved. */
function movedLayout(changes: NodeChange<DiagramFlowNode>[], current: UmlLayout): UmlLayout | null {
  let next: UmlLayout | null = null
  for (const c of changes) {
    if (c.type === 'position' && c.position) {
      next = {
        ...(next ?? current),
        [c.id]: { x: Math.round(c.position.x), y: Math.round(c.position.y) },
      }
    }
  }
  return next
}

/** The selection after React Flow's select changes to nodes or edges; null when none changed. */
function nextSelection(
  current: UmlSelection,
  changes: (NodeChange<DiagramFlowNode> | EdgeChange<DiagramFlowEdge>)[],
  kind: 'elements' | 'relations',
): UmlSelection | null {
  const picks = changes.filter((c) => c.type === 'select')
  if (!picks.length) return null
  if (kind === 'elements') {
    const out = new Set(current.elements)
    for (const c of picks) {
      if (c.selected) out.add(c.id)
      else out.delete(c.id)
    }
    return { ...current, elements: [...out] }
  }
  const out = new Set(current.relations)
  for (const c of picks) {
    const index = relationIndexOf(c.id)
    if (index === null) continue
    if (c.selected) out.add(index)
    else out.delete(index)
  }
  return { ...current, relations: [...out].sort((a, b) => a - b) }
}

export { flowEdges, flowNodes, movedLayout, nextSelection }
