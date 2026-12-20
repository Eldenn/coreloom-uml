import { z } from 'zod'
import { isTestPath, normalizeModule } from './code-graph.ts'
import {
  appKey,
  CODE_MAP_LIMITS,
  type CodeEdge,
  type CodeMap,
  type CodeNode,
  compare,
  dirname,
  ENTRY_KINDS,
  folderKey,
  HTTP_METHODS,
  within,
} from './code-map.ts'
import { detectEntryPoints } from './entry-points.ts'
import { SOURCE_FOLDERS, WORKSPACE_FOLDERS } from './excluded-paths.ts'

/**
 * The architecture graph of a code map, built without a model: what the Code tab explores, one
 * level at a time.
 *
 * - System: the applications, the libraries they use, the workers that run their jobs, and the
 *   stores and outside services they reach.
 * - Application: its business modules (the map's `domain` nodes, or folders when the map has
 *   none) and who depends on whom, each with its processes and entities.
 * - Module: its entities (tables with their columns, and the models that use them) and its
 *   processes (a route or a job unrolled as an ordered tree of calls, helpers left out).
 *
 * Every key is a key of the map (`app:`, `domain:`, `route:`, `table:`, a symbol's `path#Name`, a
 * folder's `path/`), so that what a later step links to a node holds across maps; the nodes the
 * map has no node for (workers, stores, services) are keyed under `SYSTEM_KEY_PREFIX`, which no
 * key of the map starts with. The graph holds names, paths, lines and keys, never source code.
 * Same map, same graph, byte for byte: everything is sorted by key.
 */

/** The version of the stored graph: a change an older reader would misread bumps it. */
export const ARCHITECTURE_GRAPH_VERSION = 1

/**
 * The prefix of the keys of the nodes the map has no node for: workers
 * (`system:worker:apps/api`), stores (`system:store:postgres`) and outside services
 * (`system:service:e2b`). No key of a code map starts with it (format 2 uses `app:`, `domain:`,
 * `route:`, `table:`, `external:`, `module:` and repository paths), so `app:` and `domain:` keys
 * keep meaning exactly the map's nodes.
 */
export const SYSTEM_KEY_PREFIX = 'system:'

/** Bounds of a stored graph: past them, nodes are cut by key and `truncated` says so. */
export const ARCHITECTURE_GRAPH_LIMITS = {
  nodes: 20_000,
  edges: 60_000,
  processes: 5_000,
  /** Steps of one process, the entry included. */
  steps: 60,
  /** Levels of calls below the entry. */
  depth: 8,
  /** Columns of one entity. */
  fields: 300,
  /** Map keys one node stands for (a store's packages, a worker's jobs, an entity's models). */
  codeKeys: 100,
  /** Outside services one step calls. */
  externals: 10,
} as const

/**
 * Outside packages that tell a store or a service the code uses, when no `external` node says
 * it: the database drivers and ORMs, Redis clients and the queues that run on Redis, object
 * storage, and E2B. Kept short: a package belongs here only when importing it means the
 * application talks to that store at run time.
 * - `pg`, `postgres`: Postgres drivers. `mysql2`: MySQL.
 * - `@adonisjs/lucid`, `knex`, `typeorm`, `@prisma/client`, `drizzle-orm`: a SQL database whose
 *   engine the package does not tell (see `POSTGRES_COLUMN_TYPES`).
 * - `ioredis`, `redis`, `@adonisjs/redis`: Redis. `bullmq`, `@nemoventures/adonis-jobs`: queues
 *   that live in Redis.
 * - `@aws-sdk/client-s3`, `@adonisjs/drive`, `flydrive`: object storage.
 * - `e2b`: E2B sandboxes.
 */
export const KNOWN_PACKAGES = {
  pg: 'postgres',
  postgres: 'postgres',
  mysql2: 'mysql',
  '@adonisjs/lucid': 'database',
  knex: 'database',
  typeorm: 'database',
  '@prisma/client': 'database',
  'drizzle-orm': 'database',
  ioredis: 'redis',
  redis: 'redis',
  '@adonisjs/redis': 'redis',
  bullmq: 'redis',
  '@nemoventures/adonis-jobs': 'redis',
  '@aws-sdk/client-s3': 'object-storage',
  '@adonisjs/drive': 'object-storage',
  flydrive: 'object-storage',
  e2b: 'e2b',
} as const

/** The `external` nodes of the extractor that are a store: the others are outside services. */
const KNOWN_EXTERNALS: Readonly<Record<string, SystemComponentId>> = {
  redis: 'redis',
  drive: 'object-storage',
  s3: 'object-storage',
  e2b: 'e2b',
}

/** The stores and services `KNOWN_PACKAGES` and `KNOWN_EXTERNALS` name, with how they read. */
const SYSTEM_COMPONENTS = {
  postgres: { kind: 'store', name: 'Postgres' },
  mysql: { kind: 'store', name: 'MySQL' },
  database: { kind: 'store', name: 'Database' },
  redis: { kind: 'store', name: 'Redis' },
  'object-storage': { kind: 'store', name: 'Object storage' },
  e2b: { kind: 'service', name: 'E2B' },
} as const
type SystemComponentId = keyof typeof SYSTEM_COMPONENTS

/**
 * Column types a SQL database has only when it is Postgres: a database (`database` above) whose
 * tables declare one is Postgres. Only types a migration writes through `specificType` (which the
 * map keeps as written) and that no other engine has; never a builder method such as `uuid`,
 * `inet` or `jsonb`, which Knex offers on every dialect. A type ending in `[]` (an array) counts
 * too.
 */
export const POSTGRES_COLUMN_TYPES = ['citext', 'tsvector', 'tsquery', 'hstore', 'ltree'] as const

/**
 * Which calls a process leaves out: the helpers, so that the tree reads as the steps of the
 * process. A callee is a helper when
 * - it is in a folder of cross-cutting or presentational code (`folders`), or
 * - at least `minCallers` different functions call it (an all-purpose utility, an ownership or
 *   flag check), or
 * - it is in its caller's file and calls nothing (a private helper of that file).
 * Only functions and methods are steps, and calls from test files are not counted; a helper is
 * left out with everything below it, and a call into another package of the repository (a
 * library) is a step that is not unrolled further.
 */
export const PROCESS_HELPER_RULE = {
  folders: ['shared', 'utils', 'util', 'helpers', 'helper', 'common', 'constants', 'serializers'],
  minCallers: 8,
} as const

export const GRAPH_NODE_KINDS = [
  'application',
  'library',
  'worker',
  'store',
  'service',
  'domain',
  'module',
  'entity',
] as const
export type GraphNodeKind = (typeof GRAPH_NODE_KINDS)[number]

/**
 * - `uses`: an application or a library imports a library.
 * - `depends`: a module imports or calls another one (or an application another application).
 * - `stores`: something reads or writes a store (its tables, a client of it).
 * - `calls`: something calls an outside service.
 * - `runs`: an application runs a worker for its jobs.
 */
export const GRAPH_EDGE_KINDS = ['uses', 'depends', 'stores', 'calls', 'runs'] as const
export type GraphEdgeKind = (typeof GRAPH_EDGE_KINDS)[number]

/** `framework` when the map names what the application declares (domains, routes, tables). */
export const GRAPH_LEVELS = ['framework', 'generic'] as const

/** How the steps of a process are ordered among siblings: by key (the map holds no call order). */
export const STEP_ORDER = 'key'

const key = z.string().min(1).max(CODE_MAP_LIMITS.key)
const name = z.string().min(1).max(CODE_MAP_LIMITS.name)
const path = z.string().min(1).max(CODE_MAP_LIMITS.path)
const count = z.number().int().nonnegative()
const line = z.number().int().positive()

const graphFieldSchema = z.object({
  key,
  name,
  type: name.optional(),
  nullable: z.boolean().optional(),
})

export const graphNodeSchema = z.object({
  key,
  kind: z.enum(GRAPH_NODE_KINDS),
  name,
  /** The node it is inside: an application for a module, a module for an entity. */
  parent: key.optional(),
  path: path.optional(),
  line: line.optional(),
  /** Applications and libraries: whether the map named what the application declares. */
  level: z.enum(GRAPH_LEVELS).optional(),
  /** The map's nodes it stands for, when its own key is not one (or not the only one). */
  codeKeys: z.array(key).max(ARCHITECTURE_GRAPH_LIMITS.codeKeys).optional(),
  /** Modules: what they hold. */
  counts: z
    .object({ files: count, routes: count, jobs: count, processes: count, entities: count })
    .optional(),
  /** Entities: the columns of the table. */
  fields: z.array(graphFieldSchema).max(ARCHITECTURE_GRAPH_LIMITS.fields).optional(),
})
export type GraphNode = z.infer<typeof graphNodeSchema>

export const graphEdgeSchema = z.object({
  from: key,
  to: key,
  kind: z.enum(GRAPH_EDGE_KINDS),
  /** How many links of the map it stands for. */
  count: z.number().int().positive(),
})
export type GraphEdge = z.infer<typeof graphEdgeSchema>

/**
 * One step of a process: `depth` 0 is the entry, a step's children follow it, deeper by one.
 * Siblings are in the order of their keys, NOT the order of the calls: the map does not hold where
 * in its caller a call is (see `GraphProcess.stepOrder`).
 */
export const processStepSchema = z.object({
  key,
  name,
  depth: z.number().int().min(0).max(ARCHITECTURE_GRAPH_LIMITS.depth),
  path: path.optional(),
  line: line.optional(),
  /** The `external:` keys of the map this step calls. */
  externals: z.array(key).max(ARCHITECTURE_GRAPH_LIMITS.externals).optional(),
})
export type ProcessStep = z.infer<typeof processStepSchema>

export const graphProcessSchema = z.object({
  /** The route's key for a route the map declares, else the entry's own key. */
  key,
  kind: z.enum(ENTRY_KINDS),
  name,
  /** The module (or application) it belongs to. */
  parent: key.optional(),
  route: z
    .object({
      method: z.enum(HTTP_METHODS),
      path: z.string().min(1).max(CODE_MAP_LIMITS.routePath),
    })
    .optional(),
  /**
   * The tree of calls, in pre-order (a step, then its children), deterministic. The calls a step
   * makes are siblings sorted by key, not by the order the code makes them in.
   */
  steps: z.array(processStepSchema).min(1).max(ARCHITECTURE_GRAPH_LIMITS.steps),
  /**
   * How siblings are ordered: `key` (the only value today) says by key, not by call order, so that
   * a reader never takes the steps for a sequence. A later format may add the call order.
   */
  stepOrder: z.literal(STEP_ORDER),
  /** Calls were left out past `ARCHITECTURE_GRAPH_LIMITS.steps` or `.depth`. */
  truncated: z.boolean().optional(),
})
export type GraphProcess = z.infer<typeof graphProcessSchema>

export const architectureGraphSchema = z
  .object({
    version: z.literal(ARCHITECTURE_GRAPH_VERSION),
    nodes: z.array(graphNodeSchema).max(ARCHITECTURE_GRAPH_LIMITS.nodes),
    edges: z.array(graphEdgeSchema).max(ARCHITECTURE_GRAPH_LIMITS.edges),
    processes: z.array(graphProcessSchema).max(ARCHITECTURE_GRAPH_LIMITS.processes),
    /** Something was cut to stay within `ARCHITECTURE_GRAPH_LIMITS`. */
    truncated: z.boolean().optional(),
  })
  .superRefine((graph, context) => {
    const keys = new Set(graph.nodes.map((node) => node.key))
    if (keys.size !== graph.nodes.length) {
      context.addIssue({ code: 'custom', path: ['nodes'], message: 'Duplicate node keys' })
    }
    for (const [index, node] of graph.nodes.entries()) {
      if (node.parent !== undefined && !keys.has(node.parent)) {
        context.addIssue({ code: 'custom', path: ['nodes', index, 'parent'], message: 'Unknown' })
      }
    }
    for (const [index, edge] of graph.edges.entries()) {
      if (!keys.has(edge.from) || !keys.has(edge.to)) {
        context.addIssue({ code: 'custom', path: ['edges', index], message: 'Unknown end' })
      }
    }
    for (const [index, process] of graph.processes.entries()) {
      if (process.parent !== undefined && !keys.has(process.parent)) {
        context.addIssue({ code: 'custom', path: ['processes', index], message: 'Unknown parent' })
      }
    }
  })
export type ArchitectureGraph = z.infer<typeof architectureGraphSchema>

/** Reads a stored graph back, checked and bounded; null when it does not read. */
export function parseArchitectureGraph(value: unknown): ArchitectureGraph | null {
  const result = architectureGraphSchema.safeParse(value)
  return result.success ? result.data : null
}

/**
 * Whether a package of the repository is an application or a library, from what the map shows:
 * an application holds code (a file outside tests) and runs (it declares a route, a job, a command
 * or another entry point) or nothing else of the repository imports it; anything else is a
 * library: imported by the applications, or a package of presets and settings with no code.
 * THE definition of an application: `buildArchitectureGraph` uses it, and what reads a map for
 * the architecture model reuses it.
 */
export function appRole(facts: {
  hasCode: boolean
  hasEntryPoint: boolean
  importedByOtherApps: boolean
}): 'application' | 'library' {
  if (!facts.hasCode) return 'library'
  return facts.hasEntryPoint || !facts.importedByOtherApps ? 'application' : 'library'
}

type App = { key: string; name: string; folder: string; declared: boolean }
type Unit = { key: string; kind: 'domain' | 'module'; name: string; folder: string; app: App }

/** The map, indexed once. */
type Index = {
  byKey: ReadonlyMap<string, CodeNode>
  outgoing: ReadonlyMap<string, readonly CodeEdge[]>
  incoming: ReadonlyMap<string, readonly CodeEdge[]>
  /** The distinct callers of each node. */
  callers: ReadonlyMap<string, ReadonlySet<string>>
}

/** Where each path of the map lies: its application, and its module. */
type Places = {
  apps: readonly App[]
  appOf: (filePath: string) => App | undefined
  unitOf: (filePath: string | undefined) => Unit | undefined
  /** The module a node is in, else its application. */
  ownerOf: (node: CodeNode | undefined) => string | undefined
  /** Every module met so far (all of them once every file was placed). */
  units: ReadonlyMap<string, Unit>
  appsWithDomains: ReadonlySet<string>
}

type EdgeSet = {
  link: (from: string | undefined, to: string | undefined, kind: GraphEdgeKind, by?: number) => void
  list: () => (GraphEdge & { id: string })[]
}

type Components = {
  /** The key of the store or service `id` names for code of `app`, noting the map key that says so. */
  reach: (
    id: string,
    app: App | undefined,
    codeKey: string,
  ) => { key: string; kind: 'store' | 'service' }
  nodes: () => GraphNode[]
}

function push<K, V>(map: Map<K, V[]>, at: K, value: V) {
  const list = map.get(at)
  if (list) list.push(value)
  else map.set(at, [value])
}

function systemKey(kind: 'store' | 'service' | 'worker', id: string): string {
  return `${SYSTEM_KEY_PREFIX}${kind}:${id}`
}

function byNodeKey(a: { key: string }, b: { key: string }): number {
  return compare(a.key, b.key)
}

/** `{ path, line }` of a node, each only when known. */
function where(node: CodeNode): { path?: string; line?: number } {
  return {
    ...(node.path !== undefined ? { path: node.path } : {}),
    ...(node.line !== undefined ? { line: node.line } : {}),
  }
}

function inTests(node: CodeNode | undefined): boolean {
  return node?.path === undefined || isTestPath(node.path)
}

/** Whether a module name is `pkg`, a subpath of it, or graphify's normalized form of it. */
function isPackage(moduleName: string, pkg: string): boolean {
  return (
    moduleName === pkg ||
    moduleName.startsWith(`${pkg}/`) ||
    normalizeModule(moduleName) === normalizeModule(pkg)
  )
}

function knownPackage(moduleName: string): SystemComponentId | undefined {
  for (const [pkg, id] of Object.entries(KNOWN_PACKAGES)) if (isPackage(moduleName, pkg)) return id
  return undefined
}

/**
 * A name the graph's schema takes: one built from a folder (a module's, an application's) is
 * only bounded by the path's length, so a folder name past `CODE_MAP_LIMITS.name` is cut.
 */
function cutName(value: string): string {
  return value.slice(0, CODE_MAP_LIMITS.name)
}

function indexMap(map: CodeMap): Index {
  const byKey = new Map(map.nodes.map((node) => [node.key, node]))
  const outgoing = new Map<string, CodeEdge[]>()
  const incoming = new Map<string, CodeEdge[]>()
  const callers = new Map<string, Set<string>>()
  for (const edge of map.edges) {
    push(outgoing, edge.from, edge)
    push(incoming, edge.to, edge)
    // A call from a test never makes a function a helper (`PROCESS_HELPER_RULE.minCallers`).
    if (edge.kind === 'calls' && !inTests(byKey.get(edge.from))) {
      const set = callers.get(edge.to) ?? new Set<string>()
      set.add(edge.from)
      callers.set(edge.to, set)
    }
  }
  return { byKey, outgoing, incoming, callers }
}

function edgesOut(index: Index, from: string, kind: CodeEdge['kind']): CodeEdge[] {
  return (index.outgoing.get(from) ?? []).filter((edge) => edge.kind === kind)
}

/** The applications the map declares or, for a map without any, its workspace packages. */
function findApps(map: CodeMap): App[] {
  const declared = map.nodes.filter((node) => node.kind === 'app')
  if (declared.length > 0) {
    return declared.map((node) => ({
      key: node.key,
      name: node.name,
      folder: node.path ?? '',
      declared: true,
    }))
  }
  const folders = new Set<string>()
  let atRoot = false
  for (const node of map.nodes) {
    if (node.kind !== 'file' || inTests(node)) continue
    const segments = (node.path as string).split('/')
    if (
      segments.length > 2 &&
      (WORKSPACE_FOLDERS as readonly string[]).includes(segments[0] as string)
    ) {
      folders.add(`${segments[0] as string}/${segments[1] as string}`)
    } else atRoot = true
  }
  const apps: App[] = [...folders].map((folder) => ({
    key: appKey(folder),
    name: cutName(folder),
    folder,
    declared: false,
  }))
  if (atRoot || apps.length === 0) {
    const repository = map.header.repository?.split('/').filter(Boolean).pop()
    const rootName = repository?.slice(0, CODE_MAP_LIMITS.name) || '.'
    apps.push({ key: appKey(''), name: rootName, folder: '', declared: false })
  }
  return apps
}

/** The deepest item whose `folder` holds a path, cached by the path's folder. */
function deepestHolder<T extends { folder: string }>(items: readonly T[]) {
  const sorted = [...items].sort((a, b) => b.folder.length - a.folder.length)
  const cache = new Map<string, T | undefined>()
  return (filePath: string): T | undefined => {
    const folder = dirname(filePath)
    if (!cache.has(folder))
      cache.set(
        folder,
        sorted.find((item) => within(filePath, item.folder)),
      )
    return cache.get(folder)
  }
}

/**
 * The folder module of a file, in an application with no `domain`: the first folder under the
 * application's source folder (`src/lib`), the source folder itself for a file right in it, the
 * first folder under the application otherwise; none for a file at the application's root.
 */
function folderModule(filePath: string, app: App): string | undefined {
  const prefix = app.folder === '' ? '' : `${app.folder}/`
  const segments = filePath.slice(prefix.length).split('/')
  if (segments.length < 2) return undefined
  const first = segments[0] as string
  if ((SOURCE_FOLDERS as readonly string[]).includes(first) && segments.length > 2) {
    return `${prefix}${first}/${segments[1] as string}`
  }
  return `${prefix}${first}`
}

function placeAll(map: CodeMap): Places {
  const apps = findApps(map)
  const appOf = deepestHolder(apps)
  const units = new Map<string, Unit>()
  const domains: Unit[] = []
  for (const node of map.nodes) {
    if (node.kind !== 'domain' || node.path === undefined) continue
    const app = appOf(`${node.path}/_`)
    if (!app) continue
    const unit: Unit = { key: node.key, kind: 'domain', name: node.name, folder: node.path, app }
    units.set(unit.key, unit)
    domains.push(unit)
  }
  const appsWithDomains = new Set(domains.map((unit) => unit.app.key))
  const domainOf = deepestHolder(domains)
  const moduleOf = (filePath: string, app: App): Unit | undefined => {
    const folder = folderModule(filePath, app)
    if (folder === undefined) return undefined
    const moduleKey = folderKey(folder)
    let unit = units.get(moduleKey)
    if (!unit) {
      const moduleName = cutName(folder.slice(folder.lastIndexOf('/') + 1))
      unit = { key: moduleKey, kind: 'module', name: moduleName, folder, app }
      units.set(moduleKey, unit)
    }
    return unit
  }
  const cache = new Map<string, Unit | undefined>()
  const unitOf = (filePath: string | undefined): Unit | undefined => {
    if (filePath === undefined || isTestPath(filePath)) return undefined
    if (cache.has(filePath)) return cache.get(filePath)
    const app = appOf(filePath)
    let unit: Unit | undefined
    if (app && appsWithDomains.has(app.key)) {
      const domain = domainOf(filePath)
      unit = domain?.app === app ? domain : undefined
    } else if (app) unit = moduleOf(filePath, app)
    cache.set(filePath, unit)
    return unit
  }
  const ownerOf = (node: CodeNode | undefined): string | undefined => {
    if (inTests(node)) return undefined
    const filePath = (node as CodeNode).path as string
    return unitOf(filePath)?.key ?? appOf(filePath)?.key
  }
  return { apps, appOf, unitOf, ownerOf, units, appsWithDomains }
}

function makeEdgeSet(): EdgeSet {
  const edges = new Map<string, GraphEdge & { id: string }>()
  return {
    link(from, to, kind, by = 1) {
      if (from === undefined || to === undefined || from === to) return
      const id = `${from}\u0000${to}\u0000${kind}`
      const edge = edges.get(id)
      if (edge) edge.count += by
      else edges.set(id, { id, from, to, kind, count: by })
    },
    list: () => [...edges.values()],
  }
}

/**
 * The stores and services met, by the id `KNOWN_PACKAGES` or `KNOWN_EXTERNALS` gives them (an
 * outside service no list knows keeps the `external` node's name). A SQL database whose engine no
 * package tells is Postgres when its application's tables use a Postgres-only column type.
 */
function makeComponents(map: CodeMap, places: Places): Components {
  const postgresApps = new Set<string>()
  for (const node of map.nodes) {
    if (node.kind !== 'column' || node.path === undefined) continue
    const type = node.column?.type?.toLowerCase() ?? ''
    const postgresOnly =
      type.endsWith('[]') || POSTGRES_COLUMN_TYPES.some((known) => type.startsWith(known))
    const app = places.appOf(node.path)
    if (postgresOnly && app) postgresApps.add(app.key)
  }
  const used = new Map<string, { kind: 'store' | 'service'; name: string; codeKeys: Set<string> }>()
  return {
    reach(id, app, codeKey) {
      const resolved = id === 'database' && app && postgresApps.has(app.key) ? 'postgres' : id
      const known = (
        SYSTEM_COMPONENTS as Record<string, { kind: 'store' | 'service'; name: string }>
      )[resolved]
      const kind = known?.kind ?? 'service'
      const at = systemKey(kind, resolved)
      const component = used.get(at) ?? { kind, name: known?.name ?? resolved, codeKeys: new Set() }
      component.codeKeys.add(codeKey)
      used.set(at, component)
      return { key: at, kind }
    },
    nodes: () =>
      [...used].map(([at, component]) => ({
        key: at,
        kind: component.kind,
        name: component.name.slice(0, CODE_MAP_LIMITS.name),
        codeKeys: [...component.codeKeys]
          .sort(compare)
          .slice(0, ARCHITECTURE_GRAPH_LIMITS.codeKeys),
      })),
  }
}

/** Unrolls processes from their entry: the tree of calls (siblings by key), `PROCESS_HELPER_RULE` applied. */
function makeUnroller(index: Index, places: Places) {
  const isStep = (node: CodeNode | undefined): node is CodeNode =>
    (node?.kind === 'function' || node?.kind === 'method') && !inTests(node)
  const calleesOf = (nodeKey: string): CodeNode[] =>
    edgesOut(index, nodeKey, 'calls')
      .map((edge) => index.byKey.get(edge.to))
      .filter(isStep)
      .sort(byNodeKey)
  const isHelper = (callee: CodeNode, caller: CodeNode): boolean => {
    const folders: readonly string[] = PROCESS_HELPER_RULE.folders
    if ((callee.path as string).split('/').some((segment) => folders.includes(segment))) return true
    if ((index.callers.get(callee.key)?.size ?? 0) >= PROCESS_HELPER_RULE.minCallers) return true
    return callee.path === caller.path && calleesOf(callee.key).length === 0
  }
  const externalsOf = (nodeKey: string): string[] => {
    const externals = edgesOut(index, nodeKey, 'calls')
      .filter((edge) => index.byKey.get(edge.to)?.kind === 'external')
      .map((edge) => edge.to)
    return [...new Set(externals)].sort(compare).slice(0, ARCHITECTURE_GRAPH_LIMITS.externals)
  }
  const unroll = (entry: CodeNode): { steps: ProcessStep[]; truncated: boolean } => {
    const steps: ProcessStep[] = []
    const seen = new Set<string>()
    const home = places.appOf(entry.path as string)
    let truncated = false
    const visit = (node: CodeNode, depth: number) => {
      seen.add(node.key)
      const externals = externalsOf(node.key)
      steps.push({
        key: node.key,
        name: node.name,
        depth,
        ...where(node),
        ...(externals.length > 0 ? { externals } : {}),
      })
      // A call into another package (a library) is a step, not unrolled: its inside is its own.
      if (depth > 0 && places.appOf(node.path as string) !== home) return
      for (const callee of calleesOf(node.key)) {
        if (seen.has(callee.key) || isHelper(callee, node)) continue
        if (
          depth >= ARCHITECTURE_GRAPH_LIMITS.depth ||
          steps.length >= ARCHITECTURE_GRAPH_LIMITS.steps
        ) {
          truncated = true
          continue
        }
        visit(callee, depth + 1)
      }
    }
    visit(entry, 0)
    return { steps, truncated }
  }
  return { isStep, unroll }
}

/**
 * The processes: one per route the map declares (from the code that serves it), and one per
 * other entry point `detectEntryPoints` finds (jobs, commands, handlers, and routes of an
 * application whose routes the map does not declare).
 */
function findProcesses(map: CodeMap, index: Index, places: Places) {
  const { isStep, unroll } = makeUnroller(index, places)
  const appsWithRoutes = new Set<string>()
  const served = new Set<string>()
  const processes: GraphProcess[] = []
  for (const node of map.nodes) {
    if (node.kind !== 'route' || !node.route || inTests(node)) continue
    const handlers = (index.incoming.get(node.key) ?? [])
      .filter((edge) => edge.kind === 'serves')
      .map((edge) => index.byKey.get(edge.from))
      .filter(isStep)
      .sort(byNodeKey)
    for (const handler of handlers) served.add(handler.key)
    const routeApp = places.appOf(node.path as string)
    if (routeApp) appsWithRoutes.add(routeApp.key)
    const handler = handlers[0]
    const unrolled = handler
      ? unroll(handler)
      : { steps: [{ key: node.key, name: node.name, depth: 0, ...where(node) }], truncated: false }
    const parent = places.ownerOf(handler) ?? routeApp?.key
    processes.push({
      key: node.key,
      kind: 'route',
      name: node.name,
      ...(parent !== undefined ? { parent } : {}),
      route: node.route,
      steps: unrolled.steps,
      stepOrder: STEP_ORDER,
      ...(unrolled.truncated ? { truncated: true } : {}),
    })
  }
  for (const node of map.nodes) {
    if (node.entry === undefined || served.has(node.key) || inTests(node)) continue
    // Where the map declares routes, they are the routes: a public controller method is not one.
    const app = places.appOf(node.path as string)
    if (node.entry === 'route' && app && appsWithRoutes.has(app.key)) continue
    const parent = places.ownerOf(node)
    const unrolled = unroll(node)
    processes.push({
      key: node.key,
      kind: node.entry,
      name: node.name,
      ...(parent !== undefined ? { parent } : {}),
      steps: unrolled.steps,
      stepOrder: STEP_ORDER,
      ...(unrolled.truncated ? { truncated: true } : {}),
    })
  }
  return { processes, appsWithRoutes }
}

/**
 * Walks the map's edges once: module dependencies (imports and calls between modules of one
 * application), stores and services reached (calls to an `external`, imports of a
 * `KNOWN_PACKAGES` package), and the imports between applications (by path, or by package name
 * for an import the map kept as an outside `module`). Answers the latter, by importer.
 */
function linkMapEdges(
  map: CodeMap,
  index: Index,
  places: Places,
  edges: EdgeSet,
  components: Components,
): Map<string, Map<string, number>> {
  const appByPackage = new Map(
    places.apps.filter((app) => app.declared).map((app) => [app.name, app]),
  )
  const packageApp = (moduleName: string): App | undefined => {
    for (const [pkg, app] of appByPackage) if (isPackage(moduleName, pkg)) return app
    return undefined
  }
  const appImports = new Map<string, Map<string, number>>()
  const appImport = (from: App | undefined, to: App | undefined) => {
    if (!from || !to || from === to) return
    const targets = appImports.get(from.key) ?? new Map<string, number>()
    targets.set(to.key, (targets.get(to.key) ?? 0) + 1)
    appImports.set(from.key, targets)
  }
  const reach = (from: CodeNode, id: string, codeKey: string) => {
    const filePath = from.path as string
    const app = places.appOf(filePath)
    const component = components.reach(id, app, codeKey)
    const kind = component.kind === 'store' ? 'stores' : 'calls'
    edges.link(app?.key, component.key, kind)
    edges.link(places.unitOf(filePath)?.key, component.key, kind)
  }

  for (const edge of map.edges) {
    const from = index.byKey.get(edge.from)
    const to = index.byKey.get(edge.to)
    if (!from || !to || inTests(from)) continue
    if (edge.kind === 'calls' && to.kind === 'external') {
      reach(from, KNOWN_EXTERNALS[to.name] ?? to.name, to.key)
    } else if (edge.kind === 'imports' && to.kind === 'module') {
      const id = knownPackage(to.name)
      if (id) reach(from, id, to.key)
      appImport(places.appOf(from.path as string), packageApp(to.name))
    } else if ((edge.kind === 'imports' || edge.kind === 'calls') && !inTests(to)) {
      if (edge.kind === 'imports') {
        appImport(places.appOf(from.path as string), places.appOf(to.path as string))
      }
    }
  }
  return appImports
}

/**
 * One dependency between two modules of the same application (`domainDependencies`): `from`
 * imports or calls code of `to` `count` times (edges of the map, tests left out).
 */
export type DomainDependency = { from: string; to: string; count: number }

/** Where a node of the map is written: its key, its path and its line when known. */
export type DependencyEnd = { key: string; path: string; line?: number }

/**
 * A dependency with the edge that shows it (`domainDependencyEvidence`): the importing or calling
 * node and the node it reaches, the first by path, line and key, so that the same map always
 * names the same edge.
 */
export type DomainDependencyEvidence = DomainDependency & {
  evidence: { from: DependencyEnd; to: DependencyEnd }
}

function endOf(node: CodeNode): DependencyEnd {
  return {
    key: node.key,
    path: node.path as string,
    ...(node.line !== undefined ? { line: node.line } : {}),
  }
}

function compareEnds(a: DependencyEnd, b: DependencyEnd): number {
  return compare(a.path, b.path) || (a.line ?? 0) - (b.line ?? 0) || compare(a.key, b.key)
}

/** `domainDependencies` on a map already indexed and placed, each with its first edge. */
function unitDependencyEvidence(
  map: CodeMap,
  index: Index,
  places: Places,
): DomainDependencyEvidence[] {
  const counts = new Map<string, DomainDependencyEvidence>()
  for (const edge of map.edges) {
    if (edge.kind !== 'imports' && edge.kind !== 'calls') continue
    const from = index.byKey.get(edge.from)
    const to = index.byKey.get(edge.to)
    if (!from || !to || inTests(from) || inTests(to)) continue
    if (to.kind === 'module' || to.kind === 'external') continue
    const fromUnit = places.unitOf(from.path)
    const toUnit = places.unitOf(to.path)
    if (!fromUnit || !toUnit || fromUnit === toUnit || fromUnit.app !== toUnit.app) continue
    const id = `${fromUnit.key}\u0000${toUnit.key}`
    const evidence = { from: endOf(from), to: endOf(to) }
    const found = counts.get(id)
    if (!found) {
      counts.set(id, { from: fromUnit.key, to: toUnit.key, count: 1, evidence })
      continue
    }
    found.count += 1
    const order =
      compareEnds(evidence.from, found.evidence.from) || compareEnds(evidence.to, found.evidence.to)
    if (order < 0) found.evidence = evidence
  }
  return [...counts.values()].sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to))
}

/** `domainDependencies` on a map already indexed and placed (the graph's own pass). */
function unitDependencies(map: CodeMap, index: Index, places: Places): DomainDependency[] {
  return unitDependencyEvidence(map, index, places).map(({ from, to, count }) => ({
    from,
    to,
    count,
  }))
}

/**
 * THE definition of a dependency between two business modules of a map: the module of a file
 * (an application's `domain`, or its folder module where it declares none, keyed as the graph
 * keys them: `domain:<folder>` or `<folder>/`) imports or calls code of another module of the same
 * application, counted over the map's `imports` and `calls` edges, tests left out. Pure, sorted by
 * `from` then `to`. `buildArchitectureGraph` draws its module `depends` edges from it, and what
 * reads a map for the architecture model (links to code, drift) reuses it, so that "module A
 * depends on module B" means one thing everywhere.
 */
export function domainDependencies(map: CodeMap): DomainDependency[] {
  return unitDependencies(map, indexMap(map), placeAll(map))
}

/**
 * `domainDependencies`, the same pairs in the same order, each with the first edge that shows it
 * (by the importing node's path, line and key): the evidence the architecture drift cites.
 */
export function domainDependencyEvidence(map: CodeMap): DomainDependencyEvidence[] {
  return unitDependencyEvidence(map, indexMap(map), placeAll(map))
}

/** The tables as entities: their columns, the models that reference them, their module. */
function findEntities(
  map: CodeMap,
  index: Index,
  places: Places,
  edges: EdgeSet,
  components: Components,
): GraphNode[] {
  const entities: GraphNode[] = []
  for (const table of map.nodes) {
    if (table.kind !== 'table') continue
    const models = (index.incoming.get(table.key) ?? [])
      .filter((edge) => edge.kind === 'references')
      .map((edge) => index.byKey.get(edge.from))
      .filter((node): node is CodeNode => node?.kind === 'class' && !inTests(node))
      .sort(byNodeKey)
    const fields = edgesOut(index, table.key, 'contains')
      .map((edge) => index.byKey.get(edge.to))
      .filter((node): node is CodeNode => node?.kind === 'column')
      .sort(byNodeKey)
      .slice(0, ARCHITECTURE_GRAPH_LIMITS.fields)
      .map((column) => ({
        key: column.key,
        name: column.name,
        ...(column.column?.type !== undefined ? { type: column.column.type } : {}),
        ...(column.column?.nullable !== undefined ? { nullable: column.column.nullable } : {}),
      }))
    const model = models[0]
    const declaredIn = table.path ?? model?.path
    const app = declaredIn === undefined ? undefined : places.appOf(declaredIn)
    const parent = places.ownerOf(model) ?? app?.key
    entities.push({
      key: table.key,
      kind: 'entity',
      name: table.name,
      ...(parent !== undefined ? { parent } : {}),
      ...where(model ?? table),
      codeKeys: [table.key, ...models.map((node) => node.key)].slice(
        0,
        ARCHITECTURE_GRAPH_LIMITS.codeKeys,
      ),
      fields,
    })
    // A table lives in its application's SQL database.
    if (app) {
      const store = components.reach('database', app, table.key)
      edges.link(app.key, store.key, 'stores')
      if (parent !== app.key) edges.link(parent, store.key, 'stores')
    }
  }
  return entities
}

/**
 * The applications and libraries (`appRole`), with `uses` edges to the libraries and `depends`
 * edges to the other applications they import.
 */
function appNodes(
  map: CodeMap,
  places: Places,
  index: Index,
  processes: readonly GraphProcess[],
  appsWithRoutes: ReadonlySet<string>,
  appImports: ReadonlyMap<string, ReadonlyMap<string, number>>,
  edges: EdgeSet,
): GraphNode[] {
  const running = new Set(appsWithRoutes)
  for (const process of processes) {
    const entry = index.byKey.get(process.steps[0]?.key ?? '')
    const app = entry?.path === undefined ? undefined : places.appOf(entry.path)
    if (app) running.add(app.key)
  }
  const withCode = new Set<string>()
  for (const node of map.nodes) {
    const app =
      node.kind === 'file' && !inTests(node) ? places.appOf(node.path as string) : undefined
    if (app) withCode.add(app.key)
  }
  const imported = new Set<string>()
  for (const targets of appImports.values()) for (const to of targets.keys()) imported.add(to)
  const roles = new Map(
    places.apps.map((app) => [
      app.key,
      appRole({
        hasCode: withCode.has(app.key),
        hasEntryPoint: running.has(app.key),
        importedByOtherApps: imported.has(app.key),
      }),
    ]),
  )
  for (const [from, targets] of appImports) {
    for (const [to, by] of targets)
      edges.link(from, to, roles.get(to) === 'library' ? 'uses' : 'depends', by)
  }
  return places.apps.map((app) => ({
    key: app.key,
    kind: roles.get(app.key) ?? 'application',
    name: app.name,
    ...(app.folder !== '' ? { path: app.folder } : {}),
    level:
      places.appsWithDomains.has(app.key) || appsWithRoutes.has(app.key) ? 'framework' : 'generic',
  }))
}

/**
 * The workers: an application with jobs runs them in a worker process, which reaches the stores
 * and services its jobs call, the stores the modules its jobs go through read and write, and the
 * store its queue lives in (a queue package of `KNOWN_PACKAGES` the application imports). Runs
 * after the module edges are linked.
 */
function workerNodes(
  map: CodeMap,
  index: Index,
  places: Places,
  processes: readonly GraphProcess[],
  edges: EdgeSet,
  components: Components,
): GraphNode[] {
  const jobsByApp = new Map<App, GraphProcess[]>()
  for (const process of processes) {
    const entry = index.byKey.get(process.key)
    const app =
      process.kind === 'job' && entry?.path !== undefined ? places.appOf(entry.path) : undefined
    if (app) push(jobsByApp, app, process)
  }
  const queuesByApp = new Map<App, CodeNode[]>()
  for (const edge of map.edges) {
    const to = index.byKey.get(edge.to)
    const from = index.byKey.get(edge.from)
    if (edge.kind !== 'imports' || to?.kind !== 'module' || inTests(from)) continue
    const app = places.appOf((from as CodeNode).path as string)
    if (app && QUEUE_PACKAGES.some((pkg) => isPackage(to.name, pkg))) push(queuesByApp, app, to)
  }
  const workers: GraphNode[] = []
  const storesOfUnits = edges
    .list()
    .filter((edge) => edge.kind === 'stores' && places.units.has(edge.from))
  for (const [app, jobs] of jobsByApp) {
    const worker = systemKey('worker', app.folder === '' ? '.' : app.folder)
    workers.push({
      key: worker,
      kind: 'worker',
      name: `${app.name} worker`.slice(0, CODE_MAP_LIMITS.name),
      codeKeys: jobs
        .map((job) => job.key)
        .sort(compare)
        .slice(0, ARCHITECTURE_GRAPH_LIMITS.codeKeys),
    })
    edges.link(app.key, worker, 'runs', jobs.length)
    for (const external of jobs.flatMap((job) =>
      job.steps.flatMap((step) => step.externals ?? []),
    )) {
      const node = index.byKey.get(external)
      if (!node) continue
      const component = components.reach(KNOWN_EXTERNALS[node.name] ?? node.name, app, external)
      edges.link(worker, component.key, component.kind === 'store' ? 'stores' : 'calls')
    }
    for (const queue of queuesByApp.get(app) ?? []) {
      const id = knownPackage(queue.name)
      if (id) edges.link(worker, components.reach(id, app, queue.key).key, 'stores')
    }
    // The stores the modules its jobs go through read and write (a job's services' tables).
    const units = new Set(
      jobs.flatMap((job) => job.steps.map((step) => places.unitOf(step.path)?.key ?? '')),
    )
    for (const edge of storesOfUnits) {
      if (units.has(edge.from)) edges.link(worker, edge.to, 'stores')
    }
  }
  return workers
}

/** The queue packages of `KNOWN_PACKAGES`: the jobs of an application that imports one wait there. */
const QUEUE_PACKAGES = ['bullmq', '@nemoventures/adonis-jobs'] as const

function unitNodes(
  places: Places,
  map: CodeMap,
  processes: readonly GraphProcess[],
  entities: readonly GraphNode[],
): GraphNode[] {
  const files = new Map<string, number>()
  for (const node of map.nodes) {
    const unit = node.kind === 'file' ? places.unitOf(node.path) : undefined
    if (unit) files.set(unit.key, (files.get(unit.key) ?? 0) + 1)
  }
  const held = new Map<string, GraphProcess[]>()
  for (const process of processes) if (process.parent) push(held, process.parent, process)
  const entityCounts = new Map<string, number>()
  for (const entity of entities) {
    if (entity.parent) entityCounts.set(entity.parent, (entityCounts.get(entity.parent) ?? 0) + 1)
  }
  return [...places.units.values()].map((unit) => {
    const own = held.get(unit.key) ?? []
    return {
      key: unit.key,
      kind: unit.kind,
      name: unit.name,
      parent: unit.app.key,
      path: unit.folder,
      counts: {
        files: files.get(unit.key) ?? 0,
        routes: own.filter((process) => process.kind === 'route').length,
        jobs: own.filter((process) => process.kind === 'job').length,
        processes: own.length,
        entities: entityCounts.get(unit.key) ?? 0,
      },
    }
  })
}

/** Builds the architecture graph of a map. Pure: same map, same graph, byte for byte. */
export function buildArchitectureGraph(input: CodeMap): ArchitectureGraph {
  const map = detectEntryPoints(input)
  const index = indexMap(map)
  const places = placeAll(map)
  // Every file placed first, so that `places.units` holds every folder module.
  for (const node of map.nodes) if (node.kind === 'file') places.unitOf(node.path)
  const edges = makeEdgeSet()
  const components = makeComponents(map, places)
  const { processes, appsWithRoutes } = findProcesses(map, index, places)
  const appImports = linkMapEdges(map, index, places, edges, components)
  for (const dependency of unitDependencies(map, index, places)) {
    edges.link(dependency.from, dependency.to, 'depends', dependency.count)
  }
  const entities = findEntities(map, index, places, edges, components)
  const nodes = [
    ...appNodes(map, places, index, processes, appsWithRoutes, appImports, edges),
    ...workerNodes(map, index, places, processes, edges, components),
    ...unitNodes(places, map, processes, entities),
    ...entities,
    ...components.nodes(),
  ]
  return bounded(nodes, edges.list(), processes)
}

/** Sorts everything by key and cuts what passes the limits, with what then points nowhere. */
function bounded(
  allNodes: readonly GraphNode[],
  allEdges: readonly (GraphEdge & { id: string })[],
  allProcesses: readonly GraphProcess[],
): ArchitectureGraph {
  let truncated = false
  const unique = new Map<string, GraphNode>()
  for (const node of allNodes) if (!unique.has(node.key)) unique.set(node.key, node)
  let nodes = [...unique.values()]
  if (nodes.length > ARCHITECTURE_GRAPH_LIMITS.nodes) {
    // The system level first, then applications' modules, entities last (`GRAPH_NODE_KINDS`).
    const rank = (node: GraphNode) => GRAPH_NODE_KINDS.indexOf(node.kind)
    truncated = true
    nodes = nodes
      .sort((a, b) => rank(a) - rank(b) || byNodeKey(a, b))
      .slice(0, ARCHITECTURE_GRAPH_LIMITS.nodes)
  }
  nodes.sort(byNodeKey)
  let keys = new Set(nodes.map((node) => node.key))
  // A node whose parent was cut goes too, until none is left.
  for (;;) {
    const kept = nodes.filter((node) => node.parent === undefined || keys.has(node.parent))
    if (kept.length === nodes.length) break
    truncated = true
    nodes = kept
    keys = new Set(nodes.map((node) => node.key))
  }
  let edges = allEdges
    .filter((edge) => keys.has(edge.from) && keys.has(edge.to))
    .map(({ id: _id, ...edge }) => edge)
    .sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to) || compare(a.kind, b.kind))
  if (edges.length > ARCHITECTURE_GRAPH_LIMITS.edges) {
    truncated = true
    edges = edges.slice(0, ARCHITECTURE_GRAPH_LIMITS.edges)
  }
  let processes = allProcesses
    .filter((process) => process.parent === undefined || keys.has(process.parent))
    .sort(byNodeKey)
  if (processes.length > ARCHITECTURE_GRAPH_LIMITS.processes) {
    truncated = true
    processes = processes.slice(0, ARCHITECTURE_GRAPH_LIMITS.processes)
  }
  return {
    version: ARCHITECTURE_GRAPH_VERSION,
    nodes,
    edges,
    processes,
    ...(truncated ? { truncated: true } : {}),
  }
}
