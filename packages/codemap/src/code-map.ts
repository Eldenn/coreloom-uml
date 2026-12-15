import { z } from 'zod'

/**
 * A code map: the structure of a repository (files, symbols and the links between them, and since
 * version 2 the applications, business domains, routes, tables, validators, guards and outside
 * services a framework declares) in a format of our own, so that the extractor that produced it
 * stays replaceable. It holds names, paths, links and content hashes only, never source code.
 */

/** The version of this format. A change that an older reader would misread bumps it. */
export const CODE_MAP_VERSION = 2

/**
 * The versions `parseCodeMap` reads. An older map is upgraded in memory (`upgradeCodeMap`), never
 * refused: maps stored before version 2 and maps sent by older CLIs keep working.
 */
export const READABLE_CODE_MAP_VERSIONS = [1, CODE_MAP_VERSION] as const

/** The node kinds of version 1: all of them keep their meaning and their keys in version 2. */
const V1_NODE_KINDS = ['file', 'class', 'function', 'method', 'variable', 'module'] as const

/**
 * - `file`, `class`, `function`, `method`, `variable`: the code as written.
 * - `module`: a package the code imports from outside the repository (key `module:name`). Never a
 *   part of the repository: a business module is a `domain`.
 * - `route`: an HTTP route an application declares (key `routeKey`), with its verb and path in
 *   `route`; `path` and `line` say where it is declared. The code that handles it `serves` it.
 * - `table`: a database table (key `tableKey`); `path` and `line` say where it is created (a
 *   migration, a schema file) when the extractor knows.
 * - `column`: a column of a table (key `columnKey`), with what is known of it in `column`; its
 *   table `contains` it.
 * - `validator`: a symbol that checks input (a VineJS validator, a DTO class). It is the symbol's
 *   own node with this kind instead of `variable` or `class`, so its key stays `path#Name`.
 * - `guard`: a symbol that protects a route or code (a NestJS guard, an AdonisJS middleware, an
 *   ownership check such as `assertOwner`). Like a validator, the symbol's own node with this
 *   kind, keyed `path#Name`; it `guards` what it protects.
 * - `domain`: a business module of an application, such as `app/projects/` (key `domainKey`);
 *   `path` is its folder. It `contains` its files.
 * - `app`: an application of the repository, such as `apps/api` (key `appKey`); `path` is its
 *   folder, absent for an application at the repository root (key `app:.`). It `contains` its
 *   domains and the files that are in none.
 * - `external`: a service outside the repository the code talks to at run time (an HTTP host, a
 *   queue, a storage bucket, a mail service), key `externalKey(name)`, no path. The code reaches
 *   it with `calls`. Not a `module`, which is a package the code imports.
 *
 * Two things have no kind of their own, so that their keys stay those of version 1:
 * - a job is the class, function or method it is in version 1, with `entry: 'job'`; the code
 *   that queues it `dispatches` it;
 * - a model (Lucid, TypeORM) is a `class`; it `references` its table, and the models it relates
 *   to (`belongsTo`, `@ManyToOne`...).
 */
export const NODE_KINDS = [
  ...V1_NODE_KINDS,
  'route',
  'table',
  'column',
  'validator',
  'guard',
  'domain',
  'app',
  'external',
] as const
export type CodeNodeKind = (typeof NODE_KINDS)[number]

const V1_EDGE_KINDS = [
  'contains',
  'imports',
  'calls',
  'extends',
  'implements',
  'references',
] as const

/**
 * Every edge reads from `from` to `to`.
 * - `contains`: a file holds a symbol, a class holds a method, a table holds a column, a domain
 *   holds a file, an application holds a domain or a file.
 * - `imports`: any import, re-export or dynamic import.
 * - `calls`: a call, or a function passed to be called (`confidence: inferred`); also code that
 *   talks to an `external` service.
 * - `references`: a type named by a field, a parameter or a return value; also a model and its
 *   table, and a model and the models it relates to.
 * - `serves`: code (usually a controller method) handles a route.
 * - `reads` / `writes`: code reads from / writes to a table or a column.
 * - `validates`: a validator checks the input of a route, a class, a function or a method. The
 *   extractor points it at the code that takes the input (the controller method that applies or
 *   receives it), which `serves` its routes.
 * - `guards`: a guard protects a route, a class (a whole controller), a function or a method.
 * - `dispatches`: code queues a job (a class, function or method with `entry: 'job'`).
 */
export const EDGE_KINDS = [
  ...V1_EDGE_KINDS,
  'serves',
  'reads',
  'writes',
  'validates',
  'guards',
  'dispatches',
] as const
export type CodeEdgeKind = (typeof EDGE_KINDS)[number]

/** `extracted`: read as written in the code. `inferred`: deduced by the extractor. */
export const CONFIDENCES = ['extracted', 'inferred'] as const
export type CodeConfidence = (typeof CONFIDENCES)[number]

/** Where a process starts: an HTTP route, a background job, a CLI command, an event handler. */
export const ENTRY_KINDS = ['route', 'job', 'command', 'handler'] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]

/** The verbs of a `route`; `ANY` is a route that answers every verb (`router.any`, `@All()`). */
export const HTTP_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'ANY',
] as const
export type HttpMethod = (typeof HTTP_METHODS)[number]

export const CODE_MAP_LIMITS = {
  nodes: 100_000,
  edges: 500_000,
  /** Names, annotations and column types are cut to this length. */
  name: 200,
  path: 1024,
  annotations: 20,
  /** The path of a route, `/projects/:id`. */
  routePath: 500,
  /**
   * The scope in a route's or a table's key (the folder of the package that declares it), kept
   * short enough that every key fits `key`: a route key is at most 6 + 512 + 9 + 500 = 1027
   * characters, a column key 6 + 512 + 1 + 200 + 1 + 200 = 920.
   */
  scope: 512,
  /** Any key: `path#Name` is the longest (1024 + 1 + 200). `code_key` in the API holds 1300. */
  key: 1024 + 200 + 32,
} as const

/** A path relative to the repository root, with `/` separators and no `.` or `..` segment. */
const repoPath = z
  .string()
  .min(1)
  .max(CODE_MAP_LIMITS.path)
  .refine(isRepoPath, { message: 'Expected a relative path inside the repository' })

const name = z.string().min(1).max(CODE_MAP_LIMITS.name)

/**
 * A short text of version 2 (a column's type): no line break nor other control character, so
 * that no code can ride in it.
 */
const plainText = name.refine((value) => !hasControlCharacter(value), {
  message: 'Expected no control character',
})

/** A route's path as declared: it starts with `/` and holds no space or control character. */
const routePath = z
  .string()
  .min(1)
  .max(CODE_MAP_LIMITS.routePath)
  .refine(isRoutePath, { message: 'Expected a route path starting with / and without spaces' })

const nodeFields = {
  /**
   * Stable across commits, unlike the extractor's own ids: the path for a file (`src/a.ts`),
   * `path#Name` for a symbol (a validator included), `path#Class.method` for a method,
   * `module:name` for a package the code imports from outside the repository, and the keys of
   * `routeKey`, `tableKey`, `columnKey`, `domainKey`, `appKey` and `externalKey` for the kinds of
   * version 2 (a validator and a guard keep their symbol's `path#Name`).
   */
  key: z.string().min(1).max(CODE_MAP_LIMITS.key),
  name,
  /** Absent for what is outside the repository (a module, an external) and for a root `app`. */
  path: repoPath.optional(),
  line: z.number().int().positive().optional(),
  /** The cluster the extractor put it in. */
  community: z.number().int().nonnegative().optional(),
  entry: z.enum(ENTRY_KINDS).optional(),
  /** Decorator or annotation names, without arguments: `Get`, `Controller`. */
  annotations: z.array(name).max(CODE_MAP_LIMITS.annotations).optional(),
}

export const codeNodeSchema = z.object({
  ...nodeFields,
  kind: z.enum(NODE_KINDS),
  /**
   * The sha256 of the node's own text (a file's bytes, a symbol's span, a route's declaration, a
   * table's or a column's definition), lower-case hex, computed by the extractor where it runs
   * (see PR 1 of the code-understanding plan, which also decides how a short span is kept from
   * being guessed back from its hash): it tells what changed between two maps without storing any
   * source. Only on the kinds that have a text of their own (`HASHED_KINDS`): never on a module,
   * an external, a domain or an app. graphify gives none, so `importGraphify` never sets it.
   */
  contentHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/, { message: 'Expected a lower-case sha256 in hex (64 characters)' })
    .optional(),
  /** A `route`'s verb and path, as the application declares them: `GET`, `/projects/:id`. */
  route: z.object({ method: z.enum(HTTP_METHODS), path: routePath }).optional(),
  /**
   * What is known of a `column`: its type as declared (`string`, `varchar(255)`), and whether it
   * may be null. Both absent when the extractor cannot tell.
   */
  column: z.object({ type: plainText.optional(), nullable: z.boolean().optional() }).optional(),
})
export type CodeNode = z.infer<typeof codeNodeSchema>

export const codeEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  kind: z.enum(EDGE_KINDS),
  confidence: z.enum(CONFIDENCES),
})
export type CodeEdge = z.infer<typeof codeEdgeSchema>

const headerFields = {
  extractor: z.object({ name, version: name }),
  repository: z.string().max(CODE_MAP_LIMITS.path).optional(),
  branch: z.string().max(CODE_MAP_LIMITS.name).optional(),
  commit: z
    .string()
    .regex(/^[0-9a-f]{7,64}$/i)
    .optional(),
  /** When the extractor ran, as an ISO 8601 date. */
  generatedAt: z.iso.datetime({ offset: true }).optional(),
  nodeCount: z.number().int().nonnegative(),
  edgeCount: z.number().int().nonnegative(),
}

export const codeMapHeaderSchema = z.object({
  version: z.literal(CODE_MAP_VERSION),
  ...headerFields,
})
export type CodeMapHeader = z.infer<typeof codeMapHeaderSchema>

type Graph = {
  header: { nodeCount: number; edgeCount: number }
  nodes: readonly { key: string }[]
  edges: readonly { from: string; to: string }[]
}

/** What every version holds true: unique keys, edges between known nodes, exact counts. */
function checkGraph(map: Graph, context: z.RefinementCtx) {
  const keys = new Set<string>()
  for (const [index, node] of map.nodes.entries()) {
    if (keys.has(node.key)) {
      context.addIssue({
        code: 'custom',
        path: ['nodes', index, 'key'],
        message: `Duplicate key ${node.key}`,
      })
    }
    keys.add(node.key)
  }
  for (const [index, edge] of map.edges.entries()) {
    for (const end of ['from', 'to'] as const) {
      if (!keys.has(edge[end])) {
        context.addIssue({
          code: 'custom',
          path: ['edges', index, end],
          message: `Unknown node ${edge[end]}`,
        })
      }
    }
  }
  if (map.header.nodeCount !== map.nodes.length || map.header.edgeCount !== map.edges.length) {
    context.addIssue({
      code: 'custom',
      path: ['header'],
      message: 'The header counts do not match the nodes and edges',
    })
  }
}

/** The kinds that are code someone wrote: what serves, reads, writes, dispatches. */
const CODE_KINDS = [
  'file',
  'class',
  'function',
  'method',
  'variable',
  'validator',
  'guard',
] as const satisfies readonly CodeNodeKind[]

/** What a route, a validator or a guard may be attached to (a class: a guarded controller). */
const HANDLER_KINDS = [
  'route',
  'class',
  'function',
  'method',
] as const satisfies readonly CodeNodeKind[]

/** The kinds a `contentHash` may sit on: the ones with a text of their own. */
export const HASHED_KINDS = [
  ...CODE_KINDS,
  'route',
  'table',
  'column',
] as const satisfies readonly CodeNodeKind[]

/** The kinds of version 2: their names hold no control character. */
const V2_NODE_KINDS = NODE_KINDS.filter(
  (kind) => !(V1_NODE_KINDS as readonly string[]).includes(kind),
)

/** The ends each kind of edge of version 2 accepts; the edges of version 1 accept any node. */
const EDGE_ENDS: Partial<
  Record<CodeEdgeKind, { from?: readonly CodeNodeKind[]; to?: readonly CodeNodeKind[] }>
> = {
  serves: { from: CODE_KINDS, to: ['route'] },
  reads: { from: CODE_KINDS, to: ['table', 'column'] },
  writes: { from: CODE_KINDS, to: ['table', 'column'] },
  validates: { from: ['validator'], to: HANDLER_KINDS },
  guards: { from: ['guard'], to: HANDLER_KINDS },
  // A job is a class, a function or a method (`entry: 'job'` once entry points are detected).
  dispatches: { from: CODE_KINDS, to: ['class', 'function', 'method'] },
}

/**
 * What `contains` may join when one end is a container or a part of version 2: a table holds its
 * columns, an app its domains and files, a domain its files; an external is in nothing and holds
 * nothing. Two nodes of version 1 are free, as in version 1.
 */
const CONTAINS: Partial<Record<CodeNodeKind, readonly CodeNodeKind[]>> = {
  table: ['column'],
  app: ['domain', 'file'],
  domain: ['file'],
  external: [],
}
const CONTAINED_BY: Partial<Record<CodeNodeKind, readonly CodeNodeKind[]>> = {
  column: ['table'],
  domain: ['app'],
  app: [],
  external: [],
}

function containsProblem(from: CodeNodeKind, to: CodeNodeKind): string | undefined {
  const holds = CONTAINS[from]
  if (holds && !holds.includes(to))
    return `${capitalized(article(from))} cannot contain ${article(to)}`
  const heldBy = CONTAINED_BY[to]
  if (heldBy && !heldBy.includes(from)) {
    return `${capitalized(article(to))} cannot be contained by ${article(from)}`
  }
  return undefined
}

function capitalized(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`
}

/** Every problem of an edge's ends, each with the end it is about (none for `contains`). */
function edgeIssues(
  kind: CodeEdgeKind,
  fromKind: CodeNodeKind,
  toKind: CodeNodeKind,
): { end?: 'from' | 'to'; message: string }[] {
  const issues: { end?: 'from' | 'to'; message: string }[] = []
  if (kind === 'contains') {
    const problem = containsProblem(fromKind, toKind)
    if (problem) issues.push({ message: problem })
  }
  const ends = EDGE_ENDS[kind]
  for (const end of ['from', 'to'] as const) {
    const allowed = ends?.[end]
    const endKind = end === 'from' ? fromKind : toKind
    if (allowed && !allowed.includes(endKind)) {
      issues.push({
        end,
        message: `A ${kind} edge cannot ${end === 'from' ? 'start' : 'end'} at ${article(endKind)}`,
      })
    }
  }
  return issues
}

/**
 * What is wrong with an edge of `kind` from a node of `fromKind` to one of `toKind`, or
 * undefined when version 2 accepts it: what `parseCodeMap` checks on every edge, for a builder
 * to leave out an edge the map would be refused for.
 */
export function edgeEndsProblem(
  kind: CodeEdgeKind,
  fromKind: CodeNodeKind,
  toKind: CodeNodeKind,
): string | undefined {
  return edgeIssues(kind, fromKind, toKind)[0]?.message
}

/** What the kinds of version 2 add: keys built from their fields, fields on their kind only. */
function checkKinds(map: { nodes: CodeNode[]; edges: CodeEdge[] }, context: z.RefinementCtx) {
  const kindOf = new Map<string, CodeNodeKind>()
  for (const node of map.nodes) kindOf.set(node.key, node.kind)
  for (const [index, node] of map.nodes.entries()) {
    const problem = nodeProblem(node, kindOf)
    if (problem) context.addIssue({ code: 'custom', path: ['nodes', index], message: problem })
  }
  for (const [index, edge] of map.edges.entries()) {
    const fromKind = kindOf.get(edge.from)
    const toKind = kindOf.get(edge.to)
    if (!fromKind || !toKind) continue
    for (const { end, message } of edgeIssues(edge.kind, fromKind, toKind)) {
      const path = end === undefined ? ['edges', index] : ['edges', index, end]
      context.addIssue({ code: 'custom', path, message })
    }
  }
}

/** `a table`, `an external`. */
function article(kind: CodeNodeKind): string {
  return `${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind}`
}

function nodeProblem(
  node: CodeNode,
  kindOf: ReadonlyMap<string, CodeNodeKind>,
): string | undefined {
  if (node.route && node.kind !== 'route') return 'Only a route has a route field'
  if (node.column && node.kind !== 'column') return 'Only a column has a column field'
  if (node.contentHash !== undefined && !(HASHED_KINDS as readonly string[]).includes(node.kind)) {
    return `${capitalized(article(node.kind))} has no text of its own to hash`
  }
  if ((V2_NODE_KINDS as readonly string[]).includes(node.kind) && hasControlCharacter(node.name)) {
    return `The name of ${article(node.kind)} holds a control character`
  }
  switch (node.kind) {
    case 'route': {
      if (!node.route) return 'A route needs its method and path'
      const { method, path } = node.route
      if (scopeOf(node.key, 'route', `${method} ${path}`) === null) {
        return `A route's key is routeKey(${method}, ${path}, scope)`
      }
      return undefined
    }
    case 'table':
      if (!isSqlName(node.name) || scopeOf(node.key, 'table', node.name) === null) {
        return 'A table is named without spaces or dots, and keyed tableKey(name, scope)'
      }
      return undefined
    case 'column': {
      const table = columnTable(node.key, node.name)
      if (!isSqlName(node.name) || table === null) {
        return 'A column is named without spaces or dots, and keyed columnKey(table, name, scope)'
      }
      const tableNodeKey = node.key.slice(0, node.key.length - node.name.length - 1)
      if (kindOf.get(tableNodeKey) !== 'table') return `A column needs its table, ${tableNodeKey}`
      return undefined
    }
    case 'validator':
    case 'guard':
      if (node.path === undefined || !node.key.startsWith(`${node.path}#`)) {
        return `A ${node.kind} is a symbol: it has a path and is keyed path#Name`
      }
      return undefined
    case 'domain':
      if (node.path === undefined || node.key !== domainKey(node.path)) {
        return 'A domain has a path, its folder, and is keyed domainKey(path)'
      }
      return undefined
    case 'app':
      if (node.key !== appKey(node.path ?? '')) {
        return 'An app is keyed appKey(path), its folder; app:. without a path at the root'
      }
      return undefined
    case 'external':
      if (node.path !== undefined || node.key !== externalKey(node.name)) {
        return 'An external has no path and is keyed externalKey(name)'
      }
      return undefined
    default:
      return undefined
  }
}

export const codeMapSchema = z
  .object({
    header: codeMapHeaderSchema,
    nodes: z.array(codeNodeSchema).max(CODE_MAP_LIMITS.nodes),
    edges: z.array(codeEdgeSchema).max(CODE_MAP_LIMITS.edges),
  })
  .superRefine((map, context) => {
    checkGraph(map, context)
    checkKinds(map, context)
  })
export type CodeMap = z.infer<typeof codeMapSchema>

/** A map of version 1: the same shape, with the kinds of version 1 only. */
const codeMapV1Schema = z
  .object({
    header: z.object({ version: z.literal(1), ...headerFields }),
    nodes: z
      .array(z.object({ ...nodeFields, kind: z.enum(V1_NODE_KINDS) }))
      .max(CODE_MAP_LIMITS.nodes),
    edges: z
      .array(
        z.object({
          from: z.string().min(1),
          to: z.string().min(1),
          kind: z.enum(V1_EDGE_KINDS),
          confidence: z.enum(CONFIDENCES),
        }),
      )
      .max(CODE_MAP_LIMITS.edges),
  })
  .superRefine(checkGraph)
export type CodeMapV1 = z.infer<typeof codeMapV1Schema>

function isV1Node(node: CodeNode): node is CodeMapV1['nodes'][number] & CodeNode {
  return (
    (V1_NODE_KINDS as readonly string[]).includes(node.kind) &&
    node.contentHash === undefined &&
    node.route === undefined &&
    node.column === undefined
  )
}

function isV1Edge(edge: CodeEdge): edge is CodeMapV1['edges'][number] & CodeEdge {
  return (V1_EDGE_KINDS as readonly string[]).includes(edge.kind)
}

/**
 * The same map in version 1, for a server that reads version 1 only: null as soon as it holds a
 * fact of version 2 (a kind or edge of version 2, a `contentHash`). A map graphify alone produced
 * always converts, so a CLI keeps sending what every server reads until an extractor adds facts.
 */
export function toCodeMapV1(map: CodeMap): CodeMapV1 | null {
  const nodes: CodeMapV1['nodes'] = []
  for (const node of map.nodes) {
    if (!isV1Node(node)) return null
    const { contentHash: _hash, route: _route, column: _column, ...v1 } = node
    nodes.push(v1)
  }
  const edges: CodeMapV1['edges'] = []
  for (const edge of map.edges) {
    if (!isV1Edge(edge)) return null
    edges.push(edge)
  }
  return { header: { ...map.header, version: 1 }, nodes, edges }
}

/**
 * A map of any readable version, as the current version. Version 2 only added kinds, so a map of
 * version 1 reads the same once its header says 2: no key, kind or field changes.
 */
export function upgradeCodeMap(map: CodeMapV1 | CodeMap): CodeMap {
  const nodes: CodeNode[] = map.nodes
  const edges: CodeEdge[] = map.edges
  return { header: { ...map.header, version: CODE_MAP_VERSION }, nodes, edges }
}

export type CodeMapParseResult = { ok: true; map: CodeMap } | { ok: false; problems: string[] }

function problemsOf(error: z.ZodError): string[] {
  return error.issues
    .slice(0, 20)
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
}

function versionOf(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || !('header' in value)) return undefined
  const header = value.header
  if (typeof header !== 'object' || header === null || !('version' in header)) return undefined
  return header.version
}

/**
 * Checks a code map received from outside (the CLI, an upload). A map of an older readable
 * version is upgraded to the current one; an unknown version is refused.
 */
export function parseCodeMap(value: unknown): CodeMapParseResult {
  const version = versionOf(value)
  if (version === 1) {
    const result = codeMapV1Schema.safeParse(value)
    if (result.success) return { ok: true, map: upgradeCodeMap(result.data) }
    return { ok: false, problems: problemsOf(result.error) }
  }
  if (version !== undefined && version !== CODE_MAP_VERSION) {
    return {
      ok: false,
      problems: [
        `header.version: Unsupported code map version ${JSON.stringify(version)}: this reader ` +
          `reads versions ${READABLE_CODE_MAP_VERSIONS.join(' and ')}.`,
      ],
    }
  }
  const result = codeMapSchema.safeParse(value)
  if (result.success) return { ok: true, map: result.data }
  return { ok: false, problems: problemsOf(result.error) }
}

/**
 * The key of a route: `route:GET /projects/:id` for an application at the repository root,
 * `route:apps/api GET /projects/:id` for one in a folder. `scope` is the folder of the package
 * that declares the route (the one holding its `package.json`), so that two applications of one
 * repository may serve the same path. The key reads from its end: the path holds no space.
 */
export function routeKey(method: HttpMethod, path: string, scope = ''): string {
  return scoped('route', scope, `${method} ${path}`)
}

/**
 * The key of a table: `table:projects`, or `table:apps/api projects` when the package that
 * declares it (its migrations, its schema) is in a folder. A table's name holds no space or dot.
 */
export function tableKey(table: string, scope = ''): string {
  return scoped('table', scope, table)
}

/** The key of a column: its table's key, a dot and its name, `table:apps/api projects.name`. */
export function columnKey(table: string, column: string, scope = ''): string {
  return `${tableKey(table, scope)}.${column}`
}

/** The key of a business domain: its folder, `domain:apps/api/app/projects`. */
export function domainKey(folder: string): string {
  return `domain:${folder}`
}

/** The key of an application: its folder, `app:apps/api`, or `app:.` at the repository root. */
export function appKey(folder: string): string {
  return `app:${folder === '' ? '.' : folder}`
}

/**
 * The key of an outside service: `external:api.stripe.com`, `external:redis`. `name` is what the
 * extractor can tell of it (a host, a queue or bucket name, a provider), the same on every run.
 */
export function externalKey(name: string): string {
  return `external:${name}`
}

function scoped(prefix: string, scope: string, rest: string): string {
  return `${prefix}:${scope === '' ? '' : `${scope} `}${rest}`
}

/** The scope of a key built by `scoped`, `''` for none, or `null` when it was not built so. */
function scopeOf(key: string, prefix: string, rest: string): string | null {
  if (key === `${prefix}:${rest}`) return ''
  if (!key.startsWith(`${prefix}:`) || !key.endsWith(` ${rest}`)) return null
  const scope = key.slice(prefix.length + 1, key.length - rest.length - 1)
  return isRepoPath(scope) && scope.length <= CODE_MAP_LIMITS.scope ? scope : null
}

/** The table a column's key names, or `null` when the key is not `columnKey(table, column)`. */
function columnTable(key: string, column: string): string | null {
  if (!key.endsWith(`.${column}`)) return null
  const tablePart = key.slice(0, key.length - column.length - 1)
  const table = tablePart.slice(Math.max(tablePart.lastIndexOf(' '), tablePart.indexOf(':')) + 1)
  return isSqlName(table) && scopeOf(tablePart, 'table', table) !== null ? table : null
}

function isSqlName(value: string): boolean {
  return value.length > 0 && !/[\s.]/.test(value) && ![...value].some(isControlCharacter)
}

function isRoutePath(path: string): boolean {
  return path.startsWith('/') && !/\s/.test(path) && !hasControlCharacter(path)
}

/**
 * Characters no name, path or short text of a map may hold: controls (C0, DEL, C1: `\p{Cc}`),
 * format characters (bidi overrides and isolates, zero-width spaces and joiners, the BOM:
 * `\p{Cf}`) and the line and paragraph separators (`\p{Zl}`, `\p{Zp}`). They would let a name
 * read as something else in the interface or in a model's prompt.
 */
const CONTROL_CHARACTER = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

/** Whether `char` (one code point) is a character `CONTROL_CHARACTER` refuses. */
export function isControlCharacter(char: string): boolean {
  return CONTROL_CHARACTER.test(char)
}

function hasControlCharacter(value: string): boolean {
  return CONTROL_CHARACTER.test(value)
}

export function isRepoPath(path: string): boolean {
  if (path.startsWith('/') || path.endsWith('/') || path.includes('\\')) return false
  if (/^[A-Za-z]:/.test(path) || hasControlCharacter(path)) return false
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

/** A folder is not a node: links to one use its path with a trailing slash (`apps/api/`). */
export function folderKey(path: string): string {
  return `${path}/`
}

export function isFolderKey(key: string): boolean {
  return key.endsWith('/')
}

/** The folder a path is in, `''` at the root. */
export function dirname(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? '' : path.slice(0, index)
}

/** Whether `path` is `folder` or lies inside it; everything lies inside the root (`''`). */
export function within(path: string, folder: string): boolean {
  return folder === '' || path === folder || path.startsWith(`${folder}/`)
}

/** Plain code-unit order, the same on every machine (no locale). */
export function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
