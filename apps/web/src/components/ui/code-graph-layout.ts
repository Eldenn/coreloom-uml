import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api'

import type { VisibleGraph, VisibleNode } from '@/components/ui/code-graph-model'

/** Where a node sits: its top-left corner, in the graph's coordinates (not its group's). */
interface CodeGraphPoint {
  x: number
  y: number
}

/** Positions by node key, as `onLayout` gives them and `previousPositions` takes them back. */
type CodeGraphPositions = Readonly<Partial<Record<string, CodeGraphPoint>>>

interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** What the layout needs of the drawn graph (what goes to the worker). */
type LayoutGraph = Pick<VisibleGraph, 'nodes' | 'edges'>

/** A message to the layout worker, and its answer (boxes by key, or why it failed). */
interface CodeGraphLayoutRequest {
  id: number
  graph: LayoutGraph
  previous?: CodeGraphPositions
}

type CodeGraphLayoutResponse =
  | { id: number; boxes: Record<string, Box>; error?: undefined }
  | { id: number; error: string; boxes?: undefined }

/** ELK's `layout`, as elkjs gives it in the worker (or a test gives it in Node). */
interface ElkEngine {
  layout: (graph: ElkNode) => Promise<ElkNode>
}

const NODE_WIDTH = 216
const NODE_HEIGHT = 60
/** Room inside an open group: its label sits in the top band. */
const GROUP_PADDING = { top: 44, left: 16, bottom: 16, right: 16 }
const LAYER_GAP = 72
const NODE_GAP = 28

/**
 * The most an unchanged node may move between two layouts of a graph that gained or lost a node
 * (graph units, about a third of a node's height). The layout tests hold layouts to it.
 */
const LAYOUT_TOLERANCE = 24

const LAYOUT_OPTIONS: Record<string, string> = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.layered.spacing.nodeNodeBetweenLayers': String(LAYER_GAP),
  'elk.spacing.nodeNode': String(NODE_GAP),
  'elk.spacing.componentComponent': String(LAYER_GAP),
  // Input order breaks ties, and the input is sorted by key: the same graph, the same layout.
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  // Positions from the previous layout, when given, guide the order of nodes within a layer.
  'elk.layered.crossingMinimization.semiInteractive': 'true',
  'elk.padding': '[top=16,left=16,bottom=16,right=16]',
}

const GROUP_OPTIONS: Record<string, string> = {
  'elk.padding': `[top=${String(GROUP_PADDING.top)},left=${String(GROUP_PADDING.left)},bottom=${String(GROUP_PADDING.bottom)},right=${String(GROUP_PADDING.right)}]`,
}

/** From this many drawn nodes, ELK lays out each group on its own (see LARGE_GRAPH_OPTIONS). */
const LARGE_GRAPH = 500

/**
 * Large graphs: each group's content is laid out on its own, then the groups as boxes, instead of
 * the whole hierarchy at once. About ten times faster on 2,000 nodes (0.3 s instead of 3 s); links
 * that cross groups weigh less in the placement.
 */
const LARGE_GRAPH_OPTIONS: Record<string, string> = {
  'elk.hierarchyHandling': 'SEPARATE_CHILDREN',
}

/** ELK's input for the drawn graph; `previous` positions (by key) seed the nodes that had one. */
function toElkGraph(graph: LayoutGraph, previous: CodeGraphPositions = {}): ElkNode {
  const kids = new Map<string | undefined, VisibleNode[]>()
  for (const node of graph.nodes) kids.set(node.parent, [...(kids.get(node.parent) ?? []), node])
  const build = (node: VisibleNode, origin: CodeGraphPoint | undefined): ElkNode => {
    const seed = previous[node.key]
    const own = kids.get(node.key) ?? []
    const out: ElkNode = { id: node.key }
    if (seed && origin) {
      out.x = seed.x - origin.x
      out.y = seed.y - origin.y
    }
    if (node.expanded && own.length) {
      out.layoutOptions = GROUP_OPTIONS
      out.children = own.map((child) => build(child, seed))
    } else {
      out.width = NODE_WIDTH
      out.height = NODE_HEIGHT
    }
    return out
  }
  // `graph.nodes` and `graph.edges` are already sorted by key.
  const edges: ElkExtendedEdge[] = graph.edges.map((e) => ({
    id: e.id,
    sources: [e.from],
    targets: [e.to],
  }))
  return {
    id: '\u0000root',
    layoutOptions:
      graph.nodes.length >= LARGE_GRAPH
        ? { ...LAYOUT_OPTIONS, ...LARGE_GRAPH_OPTIONS }
        : LAYOUT_OPTIONS,
    children: (kids.get(undefined) ?? []).map((n) => build(n, { x: 0, y: 0 })),
    edges,
  }
}

/** ELK's answer as boxes by key, in the graph's coordinates (ELK's are relative to each group). */
function readElkLayout(root: ElkNode): Map<string, Box> {
  const boxes = new Map<string, Box>()
  const walk = (node: ElkNode, ox: number, oy: number) => {
    for (const child of node.children ?? []) {
      const x = ox + (child.x ?? 0)
      const y = oy + (child.y ?? 0)
      boxes.set(child.id, {
        x,
        y,
        width: child.width ?? NODE_WIDTH,
        height: child.height ?? NODE_HEIGHT,
      })
      walk(child, x, y)
    }
  }
  walk(root, 0, 0)
  return boxes
}

function median(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

function translate(boxes: ReadonlyMap<string, Box>, dx: number, dy: number): Map<string, Box> {
  return new Map([...boxes].map(([key, b]) => [key, { ...b, x: b.x + dx, y: b.y + dy }]))
}

/**
 * Keeps a new layout close to the previous one. The fresh layout is first moved as a whole so the
 * nodes both layouts share sit, on the median, where they were. Then, if the drawn graph is the
 * previous one plus or minus a few leaf nodes, the shared leaves keep their exact previous place,
 * new leaves go where the fresh layout put them relative to that shift, and each open group is
 * re-fitted around what it holds; that is kept only if no two boxes of a group overlap. Otherwise
 * (a group opened, the graph changed a lot) the shifted fresh layout is used as it is.
 */
function stabiliseLayout(
  graph: LayoutGraph,
  fresh: ReadonlyMap<string, Box>,
  previous: CodeGraphPositions | undefined,
): Map<string, Box> {
  if (!previous) return new Map(fresh)
  const shared = graph.nodes.filter((n) => previous[n.key] && fresh.has(n.key))
  if (!shared.length) return new Map(fresh)
  const dx = median(shared.map((n) => (previous[n.key]?.x ?? 0) - (fresh.get(n.key)?.x ?? 0)))
  const dy = median(shared.map((n) => (previous[n.key]?.y ?? 0) - (fresh.get(n.key)?.y ?? 0)))
  const shifted = translate(fresh, dx, dy)
  return pinned(graph, shifted, previous) ?? shifted
}

/** The shifted layout with every shared leaf back at its previous place, or null if that can't fit. */
function pinned(
  graph: LayoutGraph,
  shifted: ReadonlyMap<string, Box>,
  previous: CodeGraphPositions,
): Map<string, Box> | null {
  const leaves = graph.nodes.filter((n) => !n.expanded)
  const added = leaves.filter((n) => !previous[n.key])
  // Too much is new to keep the old places: a group opened, or a new map.
  if (added.length > Math.max(2, leaves.length * 0.1)) return null
  const out = new Map(shifted)
  const slack = groupSlack(graph, shifted)
  for (const n of leaves) {
    const seed = previous[n.key]
    const box = out.get(n.key)
    if (seed && box) out.set(n.key, { ...box, x: seed.x, y: seed.y })
  }
  // Groups first fit what was there before; new leaves then look for room around that, starting
  // from where the fresh layout put them next to their siblings (or the nodes they link to).
  const starts = new Map(added.map((n) => [n.key, startFor(graph, shifted, previous, n)]))
  for (const n of added) out.delete(n.key)
  refitGroups(graph, out, slack)
  for (const n of added) {
    const start = starts.get(n.key)
    if (!start) continue
    out.set(n.key, placeNear(graph, out, n, start))
    refitGroups(graph, out, slack)
  }
  return siblingsApart(graph, out) ? out : null
}

/**
 * Where a new leaf starts its search: its place in the fresh layout, moved as its siblings moved
 * back to their old places (else as the nodes it links to did). The fresh layout may have moved a
 * whole group; the new leaf should land by its group, not where the group went.
 */
function startFor(
  graph: LayoutGraph,
  shifted: ReadonlyMap<string, Box>,
  previous: CodeGraphPositions,
  node: VisibleNode,
): Box | undefined {
  const box = shifted.get(node.key)
  if (!box) return undefined
  const known = (key: string) => previous[key] !== undefined && shifted.has(key)
  const siblings = graph.nodes.filter(
    (n) => n.parent === node.parent && n.key !== node.key && !n.expanded && known(n.key),
  )
  const linked = graph.edges
    .flatMap((e) => {
      if (e.from === node.key) return [e.to]
      return e.to === node.key ? [e.from] : []
    })
    .filter(known)
  const refs = node.parent !== undefined && siblings.length ? siblings.map((n) => n.key) : linked
  if (!refs.length) return box
  const dx = median(refs.map((k) => (previous[k]?.x ?? 0) - (shifted.get(k)?.x ?? 0)))
  const dy = median(refs.map((k) => (previous[k]?.y ?? 0) - (shifted.get(k)?.y ?? 0)))
  return { ...box, x: box.x + dx, y: box.y + dy }
}

/** How far around its fresh place a new leaf looks for room, in half-node steps. */
const SEARCH_STEPS = 8

function union(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  }
}

/** `box` with a group's padding around it, `levels` times (once per group it would sit in). */
function withPadding(box: Box, levels: number): Box {
  return {
    x: box.x - GROUP_PADDING.left * levels,
    y: box.y - GROUP_PADDING.top * levels,
    width: box.width + (GROUP_PADDING.left + GROUP_PADDING.right) * levels,
    height: box.height + (GROUP_PADDING.top + GROUP_PADDING.bottom) * levels,
  }
}

/**
 * The free spot nearest `start` (where the fresh layout put a new leaf): inside its group's
 * current box if there is room, else anywhere a group around it can grow without running into
 * its neighbours. Free means clear of every other box with a gap, so no pinned node has to move.
 */
function placeNear(
  graph: LayoutGraph,
  boxes: ReadonlyMap<string, Box>,
  node: VisibleNode,
  start: Box,
): Box {
  const parentOf = new Map(graph.nodes.map((n) => [n.key, n.parent]))
  const chain: string[] = []
  for (let p = node.parent; p !== undefined; p = parentOf.get(p)) chain.push(p)
  const leaves = graph.nodes
    .filter((n) => n.key !== node.key && !n.expanded)
    .map((n) => boxes.get(n.key))
    .filter((b): b is Box => b !== undefined)
  const siblingsOf = (group: string) =>
    graph.nodes
      .filter((n) => n.key !== group && n.parent === parentOf.get(group))
      .map((n) => boxes.get(n.key))
      .filter((b): b is Box => b !== undefined)
  const gap = (b: Box): Box => ({
    x: b.x - NODE_GAP / 2,
    y: b.y - NODE_GAP / 2,
    width: b.width + NODE_GAP,
    height: b.height + NODE_GAP,
  })
  const free = (b: Box) =>
    leaves.every((o) => !overlaps(gap(b), o)) &&
    chain.every((group, i) => {
      const own = boxes.get(group)
      if (!own) return true
      const grown = union(own, withPadding(b, i + 1))
      return siblingsOf(group).every((o) => !overlaps(gap(grown), o))
    })
  const parent = node.parent === undefined ? undefined : boxes.get(node.parent)
  const inside = (b: Box) => !parent || fits(parent, b)
  const stepX = (NODE_WIDTH + NODE_GAP) / 2
  const stepY = (NODE_HEIGHT + NODE_GAP) / 2
  const candidates: Box[] = []
  for (let i = -SEARCH_STEPS; i <= SEARCH_STEPS; i++)
    for (let j = -SEARCH_STEPS; j <= SEARCH_STEPS; j++)
      candidates.push({ ...start, x: start.x + i * stepX, y: start.y + j * stepY })
  const distance = (b: Box) => Math.hypot(b.x - start.x, b.y - start.y)
  candidates.sort((a, b) => distance(a) - distance(b))
  return candidates.find((b) => free(b) && inside(b)) ?? candidates.find(free) ?? start
}

/** `box` fits in `group` with the group's padding around it. */
function fits(group: Box, box: Box): boolean {
  return (
    box.x >= group.x + GROUP_PADDING.left &&
    box.y >= group.y + GROUP_PADDING.top &&
    box.x + box.width <= group.x + group.width - GROUP_PADDING.right &&
    box.y + box.height <= group.y + group.height - GROUP_PADDING.bottom
  )
}

/** The room between each open group's edge and what it holds, per side, in `boxes`. */
function groupSlack(graph: LayoutGraph, boxes: ReadonlyMap<string, Box>): Map<string, Box> {
  const out = new Map<string, Box>()
  for (const group of graph.nodes.filter((n) => n.expanded)) {
    const own = boxes.get(group.key)
    const inner = childBoxes(graph, boxes, group.key)
    if (!own || !inner.length) continue
    const fit = bounds(inner)
    // Stored as a box: x/y the room left and above, width/height the room right and below.
    out.set(group.key, {
      x: fit.x - own.x,
      y: fit.y - own.y,
      width: own.x + own.width - (fit.x + fit.width),
      height: own.y + own.height - (fit.y + fit.height),
    })
  }
  return out
}

function childBoxes(graph: LayoutGraph, boxes: ReadonlyMap<string, Box>, key: string): Box[] {
  return graph.nodes
    .filter((n) => n.parent === key)
    .map((n) => boxes.get(n.key))
    .filter((b): b is Box => b !== undefined)
}

function bounds(list: readonly Box[]): Box {
  return list.reduce((acc, b) => union(acc, b))
}

/**
 * Each open group fitted around its children (deepest groups first), keeping the room ELK left
 * around them (`slack`), or the group's padding when ELK gave none.
 */
function refitGroups(graph: LayoutGraph, boxes: Map<string, Box>, slack: ReadonlyMap<string, Box>) {
  const groups = graph.nodes.filter((n) => n.expanded).sort((a, b) => b.depth - a.depth)
  for (const group of groups) {
    const inner = childBoxes(graph, boxes, group.key)
    if (!inner.length) continue
    const fit = bounds(inner)
    const room = slack.get(group.key) ?? {
      x: GROUP_PADDING.left,
      y: GROUP_PADDING.top,
      width: GROUP_PADDING.right,
      height: GROUP_PADDING.bottom,
    }
    boxes.set(group.key, {
      x: fit.x - room.x,
      y: fit.y - room.y,
      width: fit.width + room.x + room.width,
      height: fit.height + room.y + room.height,
    })
  }
}

/** No two boxes in the same group (or both at the top) overlap. */
function siblingsApart(graph: LayoutGraph, boxes: ReadonlyMap<string, Box>): boolean {
  const byParent = new Map<string | undefined, Box[]>()
  for (const n of graph.nodes) {
    const box = boxes.get(n.key)
    if (box) byParent.set(n.parent, [...(byParent.get(n.parent) ?? []), box])
  }
  for (const list of byParent.values())
    for (const [i, a] of list.entries())
      for (const b of list.slice(i + 1)) if (overlaps(a, b)) return false
  return true
}

/**
 * A layout without ELK, for when no worker can run it: each group's children in columns by their
 * longest chain of incoming edges, groups sized around them. Plainer than ELK, same box sizes.
 */
function fallbackLayout(graph: LayoutGraph): Map<string, Box> {
  const kids = new Map<string | undefined, VisibleNode[]>()
  for (const node of graph.nodes) kids.set(node.parent, [...(kids.get(node.parent) ?? []), node])
  const boxes = new Map<string, Box>()
  const place = (parent: string | undefined, ox: number, oy: number): { w: number; h: number } => {
    const list = kids.get(parent) ?? []
    const keys = new Set(list.map((n) => n.key))
    const rank = new Map(list.map((n) => [n.key, 0]))
    // Longest path from the sources, bounded by the number of siblings (cycles stop there).
    const passes = list.length
    for (let pass = 0; pass < passes; pass++)
      for (const e of graph.edges)
        if (keys.has(e.from) && keys.has(e.to))
          rank.set(
            e.to,
            Math.max(rank.get(e.to) ?? 0, Math.min(list.length, (rank.get(e.from) ?? 0) + 1)),
          )
    const columns = new Map<number, VisibleNode[]>()
    for (const n of list)
      columns.set(rank.get(n.key) ?? 0, [...(columns.get(rank.get(n.key) ?? 0) ?? []), n])
    let x = ox
    let height = 0
    for (const column of [...columns.keys()]
      .sort((a, b) => a - b)
      .map((k) => columns.get(k) ?? [])) {
      let y = oy
      let width = 0
      for (const n of column) {
        const size = n.expanded
          ? grow(place(n.key, x + GROUP_PADDING.left, y + GROUP_PADDING.top))
          : { w: NODE_WIDTH, h: NODE_HEIGHT }
        boxes.set(n.key, { x, y, width: size.w, height: size.h })
        y += size.h + NODE_GAP
        width = Math.max(width, size.w)
      }
      height = Math.max(height, y - NODE_GAP - oy)
      x += width + LAYER_GAP
    }
    return { w: Math.max(0, x - LAYER_GAP - ox), h: height }
  }
  const grow = (size: { w: number; h: number }) => ({
    w: Math.max(NODE_WIDTH, size.w + GROUP_PADDING.left + GROUP_PADDING.right),
    h: Math.max(NODE_HEIGHT, size.h + GROUP_PADDING.top + GROUP_PADDING.bottom),
  })
  place(undefined, 16, 16)
  return boxes
}

/** The top-left corner of every box, as `onLayout` reports them. */
function positionsOf(boxes: ReadonlyMap<string, Box>): Record<string, CodeGraphPoint> {
  const out: Record<string, CodeGraphPoint> = {}
  for (const [key, box] of boxes) out[key] = { x: Math.round(box.x), y: Math.round(box.y) }
  return out
}

type Direction = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'

/**
 * The box to go to from `from` with an arrow key: the nearest one whose centre lies that way,
 * where straying sideways counts double. Undefined when there is none.
 */
function nextInDirection(
  boxes: ReadonlyMap<string, Box>,
  from: string,
  direction: Direction,
  among: Iterable<string> = boxes.keys(),
): string | undefined {
  const start = boxes.get(from)
  if (!start) return undefined
  const cx = start.x + start.width / 2
  const cy = start.y + start.height / 2
  let best: { key: string; score: number } | undefined
  for (const key of among) {
    const box = boxes.get(key)
    if (key === from || !box) continue
    const dx = box.x + box.width / 2 - cx
    const dy = box.y + box.height / 2 - cy
    const along = { ArrowRight: dx, ArrowLeft: -dx, ArrowDown: dy, ArrowUp: -dy }[direction]
    const across = direction === 'ArrowLeft' || direction === 'ArrowRight' ? dy : dx
    if (along <= 1) continue
    const score = along + 2 * Math.abs(across)
    if (!best || score < best.score || (score === best.score && key < best.key))
      best = { key, score }
  }
  return best?.key
}

/** ELK's layout of the graph, kept close to `previous`: what the worker answers, by key. */
async function layoutWithElk(
  elk: ElkEngine,
  { graph, previous }: Pick<CodeGraphLayoutRequest, 'graph' | 'previous'>,
): Promise<Record<string, Box>> {
  const fresh = readElkLayout(await elk.layout(toElkGraph(graph, previous)))
  return Object.fromEntries(stabiliseLayout(graph, fresh, previous))
}

export {
  type Box,
  type CodeGraphLayoutRequest,
  type CodeGraphLayoutResponse,
  type CodeGraphPoint,
  type CodeGraphPositions,
  type ElkEngine,
  fallbackLayout,
  GROUP_PADDING,
  LAYOUT_TOLERANCE,
  type LayoutGraph,
  layoutWithElk,
  nextInDirection,
  NODE_HEIGHT,
  NODE_WIDTH,
  positionsOf,
  readElkLayout,
  stabiliseLayout,
  toElkGraph,
}
