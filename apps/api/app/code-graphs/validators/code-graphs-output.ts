import type { GraphEdge, GraphNode, GraphProcess } from '@coreloom-uml/codemap'

/** A node in a list (the levels, an opened node's children): no columns, no map keys. */
export type CodeGraphListedNode = Omit<GraphNode, 'fields' | 'codeKeys'>

/**
 * `GET /code-maps/:id/graph`: the system and application levels of the map's code graph. Keys are
 * the map's own (`app:`, `domain:`, a folder's `path/`), or `system:` for what the map has no node
 * for (workers, stores, services). Names, paths and links only, never source code.
 */
export type CodeGraphOverviewOutput = {
  nodes: CodeGraphListedNode[]
  edges: GraphEdge[]
  /** Something was left out to stay within `CODE_GRAPH_LIMITS`. */
  truncated: boolean
}

/**
 * `GET /code-maps/:id/graph/nodes?key=`: one node opened, whole (null when `key` names a
 * process), its children, its processes as trees of calls (pre-order, `depth` 0 the entry;
 * siblings sorted by key, NOT in call order: `stepOrder: 'key'`) and the edges around them.
 */
export type CodeGraphNodeOutput = {
  node: GraphNode | null
  children: CodeGraphListedNode[]
  processes: GraphProcess[]
  edges: GraphEdge[]
  truncated: boolean
}

export type CodeGraphAnswerOutput = { codeMapId: number } & CodeGraphOverviewOutput

/**
 * `GET /code-maps/:id/graph/nodes?key=`: the opened node, with `element`: the architecture model
 * element whose code links cover it (`graphNodeElement` of `app/model/`, its badge), null when
 * none does, for a process, or while `architecture-model` is off for the map's owner.
 */
export type CodeGraphNodeAnswerOutput = { codeMapId: number } & CodeGraphNodeOutput & {
    element: { id: number; key: string; label: string } | null
  }
