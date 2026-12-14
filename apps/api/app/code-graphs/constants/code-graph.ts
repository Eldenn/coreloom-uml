import { ARCHITECTURE_GRAPH_LIMITS } from '@coreloom-uml/codemap'

/** Folder of the stored graphs in Drive: `code-graphs/<projectId>/<uuid>.json.gz`. */
export const CODE_GRAPH_STORAGE_FOLDER = 'code-graphs'

/**
 * What one answer of the graph routes holds at most: the browser never receives the whole graph
 * (a map may hold 100,000 nodes), one level at a time.
 */
export const CODE_GRAPH_LIMITS = {
  /** Nodes of one answer: the system and application levels, or one node's children. */
  nodes: 1000,
  /** Edges of one answer. */
  edges: 4000,
  /** Processes of one opened node. */
  processes: 200,
  /** Levels of calls below a process's entry; the stored graph holds no more. */
  processDepth: ARCHITECTURE_GRAPH_LIMITS.depth,
  /** What a stored graph may inflate to before it is refused (and computed again). */
  inflatedBytes: 64 * 1024 * 1024,
} as const
