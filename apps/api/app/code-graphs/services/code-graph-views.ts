import type {
  ArchitectureGraph,
  GraphEdge,
  GraphNode,
  GraphNodeKind,
  GraphProcess,
} from '@coreloom-uml/codemap'
import { CODE_GRAPH_LIMITS } from '#app/code-graphs/constants/code-graph'
import type {
  CodeGraphListedNode,
  CodeGraphNodeOutput,
  CodeGraphOverviewOutput,
} from '#app/code-graphs/validators/code-graphs-output'

/** The kinds of the system level, then of the application level, in the order they are kept. */
const SYSTEM_KINDS: readonly GraphNodeKind[] = [
  'application',
  'library',
  'worker',
  'store',
  'service',
]
const APPLICATION_KINDS: readonly GraphNodeKind[] = ['domain', 'module']

/** A node as a list carries it: without its columns and the map keys it stands for. */
function listed({ fields: _fields, codeKeys: _codeKeys, ...node }: GraphNode): CodeGraphListedNode {
  return node
}

/** Edges between kept nodes, at most `CODE_GRAPH_LIMITS.edges`. */
function edgesBetween(
  graph: ArchitectureGraph,
  keep: (edge: GraphEdge) => boolean,
): { edges: GraphEdge[]; truncated: boolean } {
  const edges = graph.edges.filter(keep)
  return {
    edges: edges.slice(0, CODE_GRAPH_LIMITS.edges),
    truncated: edges.length > CODE_GRAPH_LIMITS.edges,
  }
}

/**
 * `GET /code-maps/:id/graph`: the system level (applications, libraries, workers, stores,
 * services) and the application level (each application's modules), with the edges between them,
 * within `CODE_GRAPH_LIMITS`: the system level first when something has to be cut.
 */
export function graphOverview(graph: ArchitectureGraph): CodeGraphOverviewOutput {
  const wanted = [
    ...graph.nodes.filter((node) => SYSTEM_KINDS.includes(node.kind)),
    ...graph.nodes.filter((node) => APPLICATION_KINDS.includes(node.kind)),
  ]
  const nodes = wanted.slice(0, CODE_GRAPH_LIMITS.nodes)
  const keys = new Set(nodes.map((node) => node.key))
  const { edges, truncated } = edgesBetween(
    graph,
    (edge) => keys.has(edge.from) && keys.has(edge.to),
  )
  return {
    nodes: nodes.map(listed),
    edges,
    truncated: truncated || wanted.length > nodes.length || graph.truncated === true,
  }
}

/** A process with the calls below `depth` left out. */
function withinDepth(process: GraphProcess, depth: number): GraphProcess {
  const steps = process.steps.filter((step) => step.depth <= depth)
  const cut = steps.length < process.steps.length
  return { ...process, steps, ...(cut || process.truncated ? { truncated: true } : {}) }
}

/** The processes, in order, while their JSON stays within `CODE_GRAPH_LIMITS.processBytes`. */
function withinBytes(processes: readonly GraphProcess[]): GraphProcess[] {
  const kept: GraphProcess[] = []
  let bytes = 0
  for (const process of processes) {
    bytes += Buffer.byteLength(JSON.stringify(process))
    if (bytes > CODE_GRAPH_LIMITS.processBytes) break
    kept.push(process)
  }
  return kept
}

/**
 * `GET /code-maps/:id/graph/nodes?key=`: one node opened (with its columns and the map keys it
 * stands for), its children (an application's modules, a module's entities, as a list carries
 * them), its processes (calls down to `depth`) and the edges of all of these; or one process alone
 * when `key` names one. Null when the graph has neither.
 */
export function graphNode(
  graph: ArchitectureGraph,
  key: string,
  depth: number,
): CodeGraphNodeOutput | null {
  const node: GraphNode | undefined = graph.nodes.find((item) => item.key === key)
  if (!node) {
    const process = graph.processes.find((item) => item.key === key)
    if (!process) return null
    return {
      node: null,
      children: [],
      processes: [withinDepth(process, depth)],
      edges: [],
      truncated: false,
    }
  }
  const allChildren = graph.nodes.filter((item) => item.parent === key)
  const children = allChildren.slice(0, CODE_GRAPH_LIMITS.nodes)
  const allProcesses = graph.processes.filter((item) => item.parent === key)
  const processes = withinBytes(
    allProcesses
      .slice(0, CODE_GRAPH_LIMITS.processes)
      .map((process) => withinDepth(process, depth)),
  )
  const around = new Set([key, ...children.map((child) => child.key)])
  const { edges, truncated } = edgesBetween(
    graph,
    (edge) => around.has(edge.from) || around.has(edge.to),
  )
  return {
    node,
    children: children.map(listed),
    processes,
    edges,
    truncated:
      truncated || allChildren.length > children.length || allProcesses.length > processes.length,
  }
}
