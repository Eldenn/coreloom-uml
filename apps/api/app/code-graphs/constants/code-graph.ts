import { ARCHITECTURE_GRAPH_LIMITS } from '@coreloom-uml/codemap'

/** Folder of the stored graphs in Drive: `code-graphs/<projectId>/<uuid>.json.gz`. */
export const CODE_GRAPH_STORAGE_FOLDER = 'code-graphs'

/**
 * What one answer of the graph routes holds at most: the browser never receives the whole graph
 * (a map may hold 100,000 nodes), one level at a time. The nodes of a list carry no `fields` and
 * no `codeKeys` (only an opened node does), so the counts bound the bytes too.
 */
export const CODE_GRAPH_LIMITS = {
  /** Nodes of one answer: the system and application levels, or one node's children. */
  nodes: 1000,
  /** Edges of one answer. */
  edges: 4000,
  /** Processes of one opened node. */
  processes: 200,
  /** The JSON of an opened node's processes at most: past it, the others are left out. */
  processBytes: 2 * 1024 * 1024,
  /** Levels of calls below a process's entry; the stored graph holds no more. */
  processDepth: ARCHITECTURE_GRAPH_LIMITS.depth,
  /** A graph's JSON at most, when it is stored and when it is read back (inflated). */
  inflatedBytes: 64 * 1024 * 1024,
} as const

/**
 * Why the graph computed for a map was refused before it was stored (`code_maps.graph_failure`):
 * `invalid` when its own schema refuses it, `too_large` past `CODE_GRAPH_LIMITS.inflatedBytes`.
 * The graph routes answer it (409) rather than compute the graph again at every read.
 */
export const CodeGraphFailure = {
  Invalid: 'invalid',
  TooLarge: 'too_large',
} as const
export type CodeGraphFailure = (typeof CodeGraphFailure)[keyof typeof CodeGraphFailure]
