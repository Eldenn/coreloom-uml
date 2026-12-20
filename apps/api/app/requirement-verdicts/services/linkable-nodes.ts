import type { ArchitectureGraph, CodeMap as CodeMapValue } from '@coreloom-uml/codemap'
import type { LinkCandidate } from '@coreloom-uml/llm'
import { CodeTextKind } from '#app/code-graphs/constants/code-graph-texts'
import CodeGraphText from '#app/code-graphs/models/code-graph-text'
import { codeGraphOf } from '#app/code-graphs/services/code-graph'
import { CodeMapStatus } from '#app/code-maps/constants/code-map'
import type CodeMap from '#app/code-maps/models/code-map'
import { readCodeMapFile } from '#app/code-maps/services/code-map-storage'

/*
 * What a requirement may be linked to: the nodes of a map and of its code graph that stand for a
 * part of the repository. Graph nodes first (business modules, folder modules, entities, and the
 * processes started by a route or a job), then the map's own nodes that have a path in the
 * repository (a validator, a guard, a route, a function, a file…). Outside packages (`module:`),
 * outside services, applications and the graph's `system:` nodes are never linked: they are not
 * code of the repository. Read from structure only, never from source.
 */

/** A node a link may name, as the screens and the proposal show it. */
export type LinkNode = {
  kind: string
  name: string
  path?: string
  line?: number
  /** Offered to the owner's model as a candidate (the others are linked by hand only). */
  candidate: boolean
  /**
   * The key of the map's node whose text a verdict reads for it, when it is not its own: a
   * process is read at its entry (the route's handler, the job's class), an entity at its model.
   */
  readKey?: string
  /** A route's verb and path. */
  route?: string
  /** The business module it belongs to, by name. */
  module?: string
  /** A table's columns. */
  fields?: readonly string[]
}

/** The graph's kinds a requirement may be linked to. */
const GRAPH_KINDS: ReadonlySet<string> = new Set(['domain', 'module', 'entity'])
/** The map's kinds offered to the model (the others with a path are linked by hand only). */
const CANDIDATE_MAP_KINDS: ReadonlySet<string> = new Set(['validator', 'guard', 'route'])
/** The map's kinds never linked: outside the repository, or the whole of an application. */
const NEVER_LINKED: ReadonlySet<string> = new Set(['module', 'external', 'app'])

/** Every node of `map` and `graph` a link may name, by code key. Pure, deterministic. */
export function linkableNodes(
  map: CodeMapValue,
  graph: ArchitectureGraph,
): ReadonlyMap<string, LinkNode> {
  const nodes = new Map<string, LinkNode>()
  const nameOf = new Map(graph.nodes.map((node) => [node.key, node.name]))
  const pathOf = new Map(map.nodes.map((node) => [node.key, node.path]))
  for (const node of graph.nodes) {
    if (!GRAPH_KINDS.has(node.kind)) continue
    // An entity is drawn where its model is declared: that class is what a verdict reads.
    const model =
      node.kind === 'entity' && node.path !== undefined
        ? node.codeKeys?.find((key) => key !== node.key && pathOf.get(key) === node.path)
        : undefined
    nodes.set(node.key, {
      kind: node.kind,
      name: node.name,
      ...(node.path !== undefined ? { path: node.path } : {}),
      ...(node.line !== undefined ? { line: node.line } : {}),
      candidate: true,
      ...(model !== undefined ? { readKey: model } : {}),
      ...(node.parent && node.kind === 'entity' && nameOf.has(node.parent)
        ? { module: nameOf.get(node.parent) as string }
        : {}),
      ...(node.fields?.length ? { fields: node.fields.map((field) => field.name) } : {}),
    })
  }
  for (const process of graph.processes) {
    if (nodes.has(process.key)) continue
    const entry = process.steps[0]
    nodes.set(process.key, {
      kind: 'process',
      name: process.name,
      ...(entry?.path !== undefined ? { path: entry.path } : {}),
      ...(entry?.line !== undefined ? { line: entry.line } : {}),
      candidate: true,
      ...(entry && entry.key !== process.key ? { readKey: entry.key } : {}),
      ...(process.route ? { route: `${process.route.method} ${process.route.path}` } : {}),
      ...(process.parent && nameOf.has(process.parent)
        ? { module: nameOf.get(process.parent) as string }
        : {}),
    })
  }
  for (const node of map.nodes) {
    if (nodes.has(node.key) || node.path === undefined || NEVER_LINKED.has(node.kind)) continue
    nodes.set(node.key, {
      kind: node.kind,
      name: node.name,
      path: node.path,
      ...(node.line !== undefined ? { line: node.line } : {}),
      candidate: CANDIDATE_MAP_KINDS.has(node.kind),
      ...(node.route ? { route: `${node.route.method} ${node.route.path}` } : {}),
    })
  }
  return nodes
}

/** The newest ready map of a project, read with its graph and what may be linked in it. */
export type LinkableMap = {
  codeMap: CodeMap & { storageKey: string }
  nodes: ReadonlyMap<string, LinkNode>
  /** The stored map itself (its content hashes keyed per project, as stored). */
  map: CodeMapValue
  /** The map's code graph, as the graph routes answer it. */
  graph: ArchitectureGraph
}

/**
 * The linkable nodes of `codeMap` (a ready map), or `no_graph` when its code graph cannot be built.
 * Reads the stored map and its graph (computed and stored when missing, as the graph routes do).
 */
export async function readLinkableMap(codeMap: CodeMap): Promise<LinkableMap | 'no_graph'> {
  if (codeMap.status !== CodeMapStatus.Ready || !codeMap.storageKey) return 'no_graph'
  const ready = codeMap as CodeMap & { storageKey: string }
  const graph = await codeGraphOf(ready)
  if ('failure' in graph) return 'no_graph'
  const map = await readCodeMapFile(ready.storageKey)
  return { codeMap: ready, nodes: linkableNodes(map, graph.graph), map, graph: graph.graph }
}

/**
 * The candidates of a proposal: the linkable nodes offered to the model, with the name and the
 * sentence the graph's texts gave a module or a process (the owner's or the model's), keyed by
 * code key in the project.
 */
export async function linkCandidates(
  projectId: number,
  nodes: ReadonlyMap<string, LinkNode>,
): Promise<LinkCandidate[]> {
  const texts = await CodeGraphText.query().where('projectId', projectId)
  const textOf = new Map(texts.map((text) => [`${text.kind}\u0000${text.codeKey}`, text]))
  const candidates: LinkCandidate[] = []
  for (const [key, node] of nodes) {
    if (!node.candidate) continue
    const textKind = node.kind === 'process' ? CodeTextKind.Process : CodeTextKind.Module
    const text =
      node.kind === 'process' || node.kind === 'domain' || node.kind === 'module'
        ? textOf.get(`${textKind}\u0000${key}`)
        : undefined
    candidates.push({
      key,
      kind: node.kind,
      name: node.name,
      ...(node.path !== undefined ? { path: node.path } : {}),
      ...(node.route !== undefined ? { route: node.route } : {}),
      ...(node.module !== undefined ? { module: node.module } : {}),
      ...(node.fields !== undefined ? { fields: node.fields } : {}),
      ...(text ? { text: { name: text.name, sentence: text.sentence } } : {}),
    })
  }
  return candidates
}
