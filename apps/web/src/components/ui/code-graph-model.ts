interface CodeGraphNode {
  /** Stable across versions of the graph: positions and selection are kept by key. */
  key: string
  label: string
  /** A key of `kinds` (`route`, `table`…); an unknown kind is drawn as a generic box. */
  kind: string
  /** The key of the group it sits in. */
  parent?: string
  /** A key of `statuses`, for the status layer. */
  status?: string
  /** A short word drawn on the node (\"3 issues\", \"v2\"). */
  badge?: string
  /** One sentence, read by screen readers and shown in the list view. */
  description?: string
}

/** A link between two nodes: `calls`, `reads`, `writes`… `count` merges several (default 1). */
interface CodeGraphEdge {
  from: string
  to: string
  kind: string
  count?: number
}

/** What is filtered out. */
interface CodeGraphFilters {
  /** Kinds hidden from the graph (with everything inside them). */
  hiddenKinds?: readonly string[]
}

interface GraphIndex {
  byKey: ReadonlyMap<string, CodeGraphNode>
  /** Children of each group, sorted by key. */
  children: ReadonlyMap<string, readonly string[]>
  /** Nodes without a (known) parent, sorted by key. */
  roots: readonly string[]
}

/** A node as drawn: `parent` is its group, `expanded` true when its children are drawn inside it. */
interface VisibleNode {
  key: string
  node: CodeGraphNode
  parent: string | undefined
  depth: number
  /** It has children (drawn or not). */
  group: boolean
  expanded: boolean
  /** How many nodes it holds, at any depth, when it is collapsed. */
  hidden: number
}

/** An edge between two drawn nodes, standing for every edge between what they hold. */
interface VisibleEdge {
  id: string
  from: string
  to: string
  count: number
  /** The kinds it merges, sorted. */
  kinds: readonly string[]
}

interface VisibleGraph {
  /** In reading order: each group before its children, siblings by key. */
  nodes: readonly VisibleNode[]
  edges: readonly VisibleEdge[]
  /** Each node's key → the key of the drawn node that stands for it (itself, or a collapsed group). */
  shownAs: ReadonlyMap<string, string>
}

/** Ordinal order of keys (the same everywhere, unlike a locale's collation). */
function byKey(a: string, b: string): number {
  if (a === b) return 0
  return a < b ? -1 : 1
}

/** Nodes by key (the first of duplicates wins), children by parent; a parent cycle is cut at its first node. */
function indexGraph(nodes: readonly CodeGraphNode[]): GraphIndex {
  const map = new Map<string, CodeGraphNode>()
  for (const node of nodes) if (!map.has(node.key)) map.set(node.key, node)
  const parentOf = (key: string) => {
    const parent = map.get(key)?.parent
    return parent !== undefined && parent !== key && map.has(parent) ? parent : undefined
  }
  // A node whose parent chain comes back to itself becomes a root.
  const cyclic = new Set<string>()
  for (const key of map.keys()) {
    const seen = new Set([key])
    for (let p = parentOf(key); p !== undefined; p = parentOf(p)) {
      if (seen.has(p)) {
        cyclic.add(key)
        break
      }
      seen.add(p)
    }
  }
  const children = new Map<string, string[]>()
  const roots: string[] = []
  for (const key of map.keys()) {
    const parent = cyclic.has(key) ? undefined : parentOf(key)
    if (parent === undefined) roots.push(key)
    else children.set(parent, [...(children.get(parent) ?? []), key])
  }
  for (const list of children.values()) list.sort(byKey)
  return { byKey: map, children, roots: roots.sort(byKey) }
}

/** The keys of every group above `key`, nearest first. */
function ancestorsOf(index: GraphIndex, key: string): string[] {
  const out: string[] = []
  const parentOf = new Map<string, string>()
  for (const [parent, list] of index.children) for (const child of list) parentOf.set(child, parent)
  for (let p = parentOf.get(key); p !== undefined && !out.includes(p); p = parentOf.get(p))
    out.push(p)
  return out
}

function countDescendants(index: GraphIndex, key: string): number {
  let total = 0
  for (const child of index.children.get(key) ?? []) total += 1 + countDescendants(index, child)
  return total
}

/** The drawn nodes and the merged edges between them, for the groups `expanded` and the `filters`. */
function visibleGraph(
  index: GraphIndex,
  edges: readonly CodeGraphEdge[],
  expanded: ReadonlySet<string>,
  filters: CodeGraphFilters = {},
): VisibleGraph {
  const hidden = new Set(filters.hiddenKinds ?? [])
  const nodes: VisibleNode[] = []
  const shownAs = new Map<string, string>()

  const hideInside = (key: string, as: string) => {
    for (const child of index.children.get(key) ?? []) {
      const node = index.byKey.get(child)
      if (!node || hidden.has(node.kind)) continue
      shownAs.set(child, as)
      hideInside(child, as)
    }
  }
  const visit = (key: string, parent: string | undefined, depth: number) => {
    const node = index.byKey.get(key)
    if (!node || hidden.has(node.kind)) return
    const kids = (index.children.get(key) ?? []).filter((k) => {
      const child = index.byKey.get(k)
      return child !== undefined && !hidden.has(child.kind)
    })
    const open = expanded.has(key) && kids.length > 0
    const entry: VisibleNode = {
      key,
      node,
      parent,
      depth,
      group: (index.children.get(key)?.length ?? 0) > 0,
      expanded: open,
      hidden: open ? 0 : countDescendants(index, key),
    }
    nodes.push(entry)
    shownAs.set(key, key)
    if (open) for (const child of kids) visit(child, key, depth + 1)
    else hideInside(key, key)
  }
  for (const root of index.roots) visit(root, undefined, 0)

  return { nodes, edges: mergeEdges(edges, shownAs, nodes), shownAs }
}

/** Edges moved onto the drawn nodes that stand for their ends, merged by pair; inner ones dropped. */
function mergeEdges(
  edges: readonly CodeGraphEdge[],
  shownAs: ReadonlyMap<string, string>,
  nodes: readonly VisibleNode[],
): VisibleEdge[] {
  const parentOf = new Map(nodes.map((n) => [n.key, n.parent]))
  const contains = (group: string, key: string) => {
    for (let p = parentOf.get(key); p !== undefined; p = parentOf.get(p))
      if (p === group) return true
    return false
  }
  const merged = new Map<string, { from: string; to: string; count: number; kinds: Set<string> }>()
  for (const edge of edges) {
    const from = shownAs.get(edge.from)
    const to = shownAs.get(edge.to)
    // A link inside a collapsed group, or between a group and what it holds, isn't drawn.
    if (from === undefined || to === undefined || from === to) continue
    if (contains(from, to) || contains(to, from)) continue
    const id = `${from}\u0000${to}`
    const entry = merged.get(id) ?? { from, to, count: 0, kinds: new Set<string>() }
    entry.count += Math.max(1, Math.trunc(edge.count ?? 1))
    entry.kinds.add(edge.kind)
    merged.set(id, entry)
  }
  return [...merged.entries()]
    .sort(([a], [b]) => byKey(a, b))
    .map(([id, e]) => ({
      id,
      from: e.from,
      to: e.to,
      count: e.count,
      kinds: [...e.kinds].sort(byKey),
    }))
}

/** `key` and the drawn nodes linked to it (to what it holds, too, when it is an open group). */
function neighboursOf(graph: VisibleGraph, key: string): Set<string> {
  const inside = new Set([key])
  for (const node of graph.nodes)
    if (node.parent !== undefined && inside.has(node.parent)) inside.add(node.key)
  const out = new Set(inside)
  for (const edge of graph.edges) {
    if (inside.has(edge.from)) out.add(edge.to)
    if (inside.has(edge.to)) out.add(edge.from)
  }
  return out
}

function breadthFirst(
  from: string,
  to: string,
  next: (key: string) => readonly string[],
): string[] | null {
  const previous = new Map<string, string | null>([[from, null]])
  const queue = [from]
  // The queue grows while it is read: for…of sees the keys pushed on the way.
  for (const key of queue) {
    if (key === to) {
      const path: string[] = []
      for (let k: string | null | undefined = to; k; k = previous.get(k)) path.unshift(k)
      return path
    }
    for (const n of next(key)) {
      if (previous.has(n)) continue
      previous.set(n, key)
      queue.push(n)
    }
  }
  return null
}

/**
 * The shortest chain of edges from `from` to `to` (keys of the full graph), following edges in
 * their direction, else in any direction; null when they aren't connected. Neighbours are tried
 * in key order, so the same graph always gives the same path.
 */
function shortestPath(
  edges: readonly CodeGraphEdge[],
  from: string,
  to: string,
): { keys: string[]; directed: boolean } | null {
  const out = new Map<string, string[]>()
  const any = new Map<string, string[]>()
  const add = (map: Map<string, string[]>, a: string, b: string) => {
    map.set(a, [...(map.get(a) ?? []), b])
  }
  for (const e of edges) {
    add(out, e.from, e.to)
    add(any, e.from, e.to)
    add(any, e.to, e.from)
  }
  for (const list of [...out.values(), ...any.values()]) list.sort(byKey)
  const directed = breadthFirst(from, to, (k) => out.get(k) ?? [])
  if (directed) return { keys: directed, directed: true }
  const loose = breadthFirst(from, to, (k) => any.get(k) ?? [])
  return loose ? { keys: loose, directed: false } : null
}

/** A path of the full graph as drawn: each key replaced by its drawn node, repeats merged. */
function pathAsShown(keys: readonly string[], shownAs: ReadonlyMap<string, string>): string[] {
  const out: string[] = []
  for (const key of keys) {
    const shown = shownAs.get(key)
    if (shown !== undefined && out.at(-1) !== shown) out.push(shown)
  }
  return out
}

/** The ids of the drawn edges along a drawn path, in either direction. */
function pathEdgeIds(path: readonly string[], graph: VisibleGraph): Set<string> {
  const ids = new Set(graph.edges.map((e) => e.id))
  const out = new Set<string>()
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i] ?? ''
    const b = path[i + 1] ?? ''
    for (const id of [`${a}\u0000${b}`, `${b}\u0000${a}`]) if (ids.has(id)) out.add(id)
  }
  return out
}

export {
  ancestorsOf,
  type CodeGraphEdge,
  type CodeGraphFilters,
  type CodeGraphNode,
  type GraphIndex,
  indexGraph,
  mergeEdges,
  neighboursOf,
  pathAsShown,
  pathEdgeIds,
  shortestPath,
  type VisibleEdge,
  type VisibleGraph,
  visibleGraph,
  type VisibleNode,
}
