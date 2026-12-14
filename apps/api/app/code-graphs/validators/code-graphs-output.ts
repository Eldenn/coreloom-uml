import type { GraphEdge, GraphNode, GraphProcess } from '@coreloom-uml/codemap'

/**
 * `GET /code-maps/:id/graph`: the system and application levels of the map's code graph. Keys are
 * the map's own (`app:`, `domain:`, a folder's `path/`), or `system:` for what the map has no node
 * for (workers, stores, services). Names, paths and links only, never source code.
 */
export type CodeGraphOverviewOutput = {
  nodes: GraphNode[]
  edges: GraphEdge[]
  /** Something was left out to stay within `CODE_GRAPH_LIMITS`. */
  truncated: boolean
}

/**
 * `GET /code-maps/:id/graph/nodes?key=`: one node opened (null when `key` names a process), its
 * children, its processes as ordered trees of calls (pre-order, `depth` 0 the entry) and the edges
 * around them.
 */
export type CodeGraphNodeOutput = {
  node: GraphNode | null
  children: GraphNode[]
  processes: GraphProcess[]
  edges: GraphEdge[]
  truncated: boolean
}

export type CodeGraphAnswerOutput = { codeMapId: number } & CodeGraphOverviewOutput

export type CodeGraphNodeAnswerOutput = { codeMapId: number } & CodeGraphNodeOutput
