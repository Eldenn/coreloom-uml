// The Code tab's graph as coreloom-ui's CodeGraph draws it, from the API's answers: the system and
// application levels (`GET /code-maps/:id/graph`), then each level opened since
// (`GET /code-maps/:id/graph/nodes?key=`), named by the texts of the graph where there is one.
// Pure helpers, kept apart from the hooks (`code-graph.ts`) so they run in Node unit tests.
import type { CodeGraphEdge, CodeGraphNode, CodeGraphPositions } from '@/components/ui/code-graph'
import type { client } from '@/lib/client'

export type CodeGraphOverview = Awaited<ReturnType<typeof client.api.codeMaps.graph.show>>
export type CodeGraphLevel = Awaited<ReturnType<typeof client.api.codeMaps.graph.node>>
export type CodeGraphListedNode = CodeGraphOverview['nodes'][number]
export type CodeGraphFullNode = NonNullable<CodeGraphLevel['node']>
export type CodeGraphProcess = CodeGraphLevel['processes'][number]
export type CodeGraphProcessStep = CodeGraphProcess['steps'][number]
export type CodeGraphTexts = Awaited<ReturnType<typeof client.api.codeMaps.graph.texts.index>>
export type CodeGraphText = CodeGraphTexts['texts'][number]
type GraphNodeKind = CodeGraphListedNode['kind']
type ProcessKind = CodeGraphProcess['kind']

/**
 * What one `POST /code-maps/:id/graph/texts` takes at most (`CODE_TEXT_LIMITS` in
 * `apps/api/app/code-graphs/constants/code-graph-texts.ts`): keep the two in step.
 */
export const CODE_TEXT_BATCH = { modules: 12, processes: 25 } as const

/** How each kind of the graph is drawn: a kind of CodeGraph's defaults, or one the tab adds. */
export const GRAPH_KIND = {
  application: 'app',
  library: 'library',
  worker: 'worker',
  store: 'store',
  service: 'external',
  domain: 'domain',
  module: 'module',
  entity: 'entity',
} as const satisfies Record<GraphNodeKind, string>

/** A process is drawn inside its module as its entry point: a route, a job, a command… */
export const PROCESS_KIND = {
  route: 'route',
  job: 'job',
  command: 'command',
  handler: 'handler',
} as const satisfies Record<ProcessKind, string>

/** The kinds whose level is read when they are opened: what they hold is not in the overview. */
const OPENED_KINDS: ReadonlySet<GraphNodeKind> = new Set([
  'application',
  'library',
  'domain',
  'module',
])

export function opensALevel(kind: GraphNodeKind): boolean {
  return OPENED_KINDS.has(kind)
}

/** The texts by code key: a module's or a process's. */
export function textsByKey(
  texts: readonly CodeGraphText[] | undefined,
): Map<string, CodeGraphText> {
  return new Map((texts ?? []).map((text) => [text.key, text]))
}

/** What the graph knows of a key: a node of a level, or a process of an opened level. */
export interface GraphEntry {
  node?: CodeGraphListedNode
  process?: CodeGraphProcess
}

export interface DrawnCodeGraph {
  nodes: CodeGraphNode[]
  edges: CodeGraphEdge[]
  /** Every node and process by key, to name and describe the one opened. */
  entries: Map<string, GraphEntry>
  /** Something was left out of an answer to stay within the API's limits. */
  truncated: boolean
}

/**
 * The overview and every level read since, as one graph: a node once (the first answer wins), the
 * processes of a level as nodes inside it, edges once by their ends and kind. A text's name and
 * sentence stand for the node's own, as plain strings: CodeGraph renders them as text.
 */
export function drawnCodeGraph(
  overview: CodeGraphOverview,
  levels: readonly CodeGraphLevel[],
  texts: ReadonlyMap<string, CodeGraphText>,
): DrawnCodeGraph {
  const entries = new Map<string, GraphEntry>()
  const nodes: CodeGraphNode[] = []
  const edges = new Map<string, CodeGraphEdge>()
  let truncated = overview.truncated

  const addNode = (node: CodeGraphListedNode) => {
    if (entries.has(node.key)) return
    entries.set(node.key, { node })
    const text = texts.get(node.key)
    nodes.push({
      key: node.key,
      label: text?.name ?? node.name,
      kind: GRAPH_KIND[node.kind],
      ...(node.parent === undefined ? {} : { parent: node.parent }),
      ...(text ? { description: text.sentence } : {}),
    })
  }
  const addProcess = (process: CodeGraphProcess, parent: string | undefined) => {
    if (entries.has(process.key)) return
    entries.set(process.key, { process })
    const text = texts.get(process.key)
    const inside = process.parent ?? parent
    nodes.push({
      key: process.key,
      label: text?.name ?? process.name,
      kind: PROCESS_KIND[process.kind],
      ...(inside === undefined ? {} : { parent: inside }),
      ...(text ? { description: text.sentence } : {}),
    })
  }
  const addEdges = (list: readonly CodeGraphOverview['edges'][number][]) => {
    for (const edge of list) {
      const id = `${edge.from}\u0000${edge.to}\u0000${edge.kind}`
      if (!edges.has(id))
        edges.set(id, { from: edge.from, to: edge.to, kind: edge.kind, count: edge.count })
    }
  }

  for (const node of overview.nodes) addNode(node)
  addEdges(overview.edges)
  for (const level of levels) {
    truncated ||= level.truncated
    for (const child of level.children) addNode(child)
    for (const process of level.processes) addProcess(process, level.node?.key)
    addEdges(level.edges)
  }
  // A node whose parent no answer holds is drawn at the top rather than lost.
  const drawn = nodes.map((node) =>
    node.parent !== undefined && !entries.has(node.parent) ? { ...node, parent: undefined } : node,
  )
  return { nodes: drawn, edges: [...edges.values()], entries, truncated }
}

/** A process's steps, each with the steps it calls below it (pre-order, `depth` 0 the entry). */
export interface StepTree {
  step: CodeGraphProcessStep
  children: StepTree[]
}

/**
 * The steps as a tree. Siblings stay in the order the API gives (`stepOrder: 'key'`, by key): the
 * map does not hold the order of the calls, so the screen never numbers them.
 */
export function stepTree(steps: readonly CodeGraphProcessStep[]): StepTree[] {
  const roots: StepTree[] = []
  const open: StepTree[] = []
  for (const step of steps) {
    const tree: StepTree = { step, children: [] }
    open.length = Math.min(open.length, step.depth)
    const parent = open.at(-1)
    if (parent) parent.children.push(tree)
    else roots.push(tree)
    open.push(tree)
  }
  return roots
}

/** The keys of the batches of one texts pass: what is missing, then what is stale. */
export interface TextBatch {
  modules: string[]
  processes: string[]
}

/**
 * The keys a pass sends: missing ones and stale ones the model wrote (the owner's are never
 * rewritten, and the API skips them anyway), cut into batches within `CODE_TEXT_BATCH`.
 */
export function textBatches(texts: CodeGraphTexts): TextBatch[] {
  const stale = (kind: CodeGraphText['kind']) =>
    texts.texts
      .filter((text) => text.kind === kind && text.stale && text.origin === 'model')
      .map((text) => text.key)
  const modules = [...new Set([...texts.missing.modules, ...stale('module')])]
  const processes = [...new Set([...texts.missing.processes, ...stale('process')])]
  const count = Math.max(
    Math.ceil(modules.length / CODE_TEXT_BATCH.modules),
    Math.ceil(processes.length / CODE_TEXT_BATCH.processes),
  )
  return Array.from({ length: count }, (_, index) => ({
    modules: modules.slice(index * CODE_TEXT_BATCH.modules, (index + 1) * CODE_TEXT_BATCH.modules),
    processes: processes.slice(
      index * CODE_TEXT_BATCH.processes,
      (index + 1) * CODE_TEXT_BATCH.processes,
    ),
  }))
}

const GITHUB_REPOSITORY =
  /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/
const COMMIT = /^[0-9a-f]{7,64}$/i

/**
 * The file at the map's commit on GitHub, built from the repository URL and the commit the map
 * holds, never taken from a text: null when the map names no github.com repository or no commit.
 */
export function githubFileUrl(
  repositoryUrl: string | null,
  commitSha: string | null,
  path: string,
  line?: number,
): string | null {
  const match = repositoryUrl === null ? null : GITHUB_REPOSITORY.exec(repositoryUrl)
  if (!match || commitSha === null || !COMMIT.test(commitSha)) return null
  const [, owner = '', name = ''] = match
  if (name === '.' || name === '..') return null
  const file = path
    .split('/')
    .filter((part) => part !== '')
    .map(encodeURIComponent)
    .join('/')
  if (file === '' || path.split('/').some((part) => part === '..')) return null
  return `https://github.com/${owner}/${name}/blob/${commitSha}/${file}${line ? `#L${line}` : ''}`
}

/** A path the code panel can show: a file, not a folder (`path/`). */
export function isFilePath(path: string): boolean {
  return path !== '' && !path.endsWith('/')
}

/** The graph's kinds whose `path` is their folder, written without a trailing `/`. */
const FOLDER_KINDS: ReadonlySet<string> = new Set(['application', 'library', 'domain', 'module'])

/** The folder a node stands for, or null when its path (if any) is a file the panel can show. */
export function nodeFolder(node: { kind: string; path?: string }): string | null {
  if (node.path === undefined) return null
  return FOLDER_KINDS.has(node.kind) || !isFilePath(node.path) ? node.path : null
}

/** `path:line`, or the path alone. */
export function pathLine(path: string, line?: number): string {
  return line ? `${path}:${line}` : path
}

/** A file of the map, and the line a node starts at in it (to `toLine`, for a verdict's evidence). */
export interface CodeTarget {
  path: string
  line?: number
  /** The last line of a range to mark, from `line` on. */
  toLine?: number
}

/** A range of lines, 1-based and inclusive. */
export interface LineWindow {
  from: number
  to: number
}

/** Lines of one range at most (`CODE_SOURCE_VIEW_LIMITS.lines` of the API): keep in step. */
export const CODE_SOURCE_RANGE_MAX = 500

/** Lines read around a node's line: a few before it, the rest after. */
export const LINES_BEFORE = 10
export const LINES_AROUND = 200

/**
 * The first range read for a target: around its line, else the file's first lines. Always a
 * range, never the whole file: what the panel draws stays within `CODE_SOURCE_RANGE_MAX` lines,
 * whatever the file's size.
 */
export function firstWindow(target: CodeTarget): LineWindow {
  if (!target.line) return { from: 1, to: CODE_SOURCE_RANGE_MAX }
  const from = Math.max(1, target.line - LINES_BEFORE)
  // A range to mark is read whole when it fits in one read, never past it.
  const last = Math.min(target.toLine ?? target.line, from + CODE_SOURCE_RANGE_MAX - 1)
  return { from, to: Math.max(from + LINES_AROUND - 1, last) }
}

/** The lines a target marks: its line, or its range, cut to the end of the first window read. */
export function markedLines(target: CodeTarget): number[] {
  const { line } = target
  if (!line) return []
  const last = Math.min(Math.max(target.toLine ?? line, line), firstWindow(target).to)
  return Array.from({ length: last - line + 1 }, (_, index) => line + index)
}

/**
 * The range just before or after the lines `shown`, of the size that was asked for (`size`: the
 * answer may hold fewer lines), never overlapping them: each read is a sandbox and a unit of the
 * owner's hourly quota. Null when there are no such lines.
 */
export function nextWindow(
  shown: LineWindow,
  size: number,
  lineCount: number,
  direction: 'before' | 'after',
): LineWindow | null {
  if (direction === 'before') {
    if (shown.from <= 1) return null
    return { from: Math.max(1, shown.from - size), to: shown.from - 1 }
  }
  if (shown.to >= lineCount) return null
  return { from: shown.to + 1, to: Math.min(lineCount, shown.to + size) }
}

/** Positions kept per project, by code key; at most this many (the newest kept). */
export const KEPT_POSITIONS_MAX = 5000

export function positionsStorageKey(projectId: number): string {
  return `coreloom:code-graph-positions:${projectId}`
}

/** The positions an entry holds; anything that does not read as `{ key: { x, y } }` is dropped. */
export function readPositions(raw: string | null): Record<string, { x: number; y: number }> {
  if (!raw) return {}
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    // No prototype: a key such as `__proto__` or `constructor` is only a key.
    const out = Object.create(null) as Record<string, { x: number; y: number }>
    for (const [key, point] of Object.entries(value as Record<string, unknown>)) {
      if (!point || typeof point !== 'object') continue
      const { x, y } = point as { x?: unknown; y?: unknown }
      if (
        typeof x === 'number' &&
        typeof y === 'number' &&
        Number.isFinite(x) &&
        Number.isFinite(y)
      )
        out[key] = { x, y }
    }
    return out
  } catch {
    return {}
  }
}

/** The kept positions with a new layout's over them, the newest last, within `KEPT_POSITIONS_MAX`. */
export function mergePositions(
  kept: Readonly<Record<string, { x: number; y: number }>>,
  next: CodeGraphPositions,
): Record<string, { x: number; y: number }> {
  const merged = new Map(Object.entries(kept))
  for (const [key, point] of Object.entries(next)) {
    if (!point) continue
    merged.delete(key)
    merged.set(key, { x: point.x, y: point.y })
  }
  const entries = [...merged.entries()]
  return Object.fromEntries(entries.slice(Math.max(0, entries.length - KEPT_POSITIONS_MAX)))
}
