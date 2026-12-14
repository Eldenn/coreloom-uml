import { z } from 'zod'

import {
  CODE_MAP_LIMITS,
  CODE_MAP_VERSION,
  type CodeConfidence,
  type CodeEdge,
  type CodeEdgeKind,
  type CodeMap,
  type CodeNode,
  type CodeNodeKind,
  compare,
  isControlCharacter,
  isRepoPath,
} from './code-map.ts'
import { detectEntryPoints } from './entry-points.ts'
import {
  DEFAULT_EXCLUDED_PATHS,
  isExcludedPath,
  type PathFilter,
  pathPatternProblem,
} from './excluded-paths.ts'
import { aliasResolver, type ImportAliases } from './import-aliases.ts'

/**
 * Reads the `graph.json` that graphify writes (`graphify-out/graph.json`, a NetworkX node-link
 * graph). Only the fields listed here are read: the ones prefixed with `_` are graphify's own and
 * change between versions.
 */

/** The `schema_version` of `graph.json` this importer reads. */
export const GRAPHIFY_SCHEMA_VERSION = 1
/** The graphify release the importer was written and tested against (PyPI `graphifyy`). */
export const GRAPHIFY_TESTED_VERSION = '0.9.108'

/**
 * Characters a package folder written into `.graphifyignore` may not hold: whitespace (a line
 * break would add a rule of its own) and what gitignore reads as a pattern or an escape
 * (`* ? [ ] ! # \`). A folder holding one is not written: graphify reads it, `importGraphify`
 * still drops what it should not keep.
 */
const IGNORE_SPECIAL = /[\s*?[\]!#\\]/

/**
 * The `.graphifyignore` the CLI and the GitHub import write, so that graphify does not read the
 * folders of `DEFAULT_EXCLUDED_PATHS` that nobody wrote (generated, vendored, tooling; tests are
 * read, since `include` may keep them). graphify reads it with gitignore's rules: `name/` is a
 * folder at any depth, and a leading `/` anchors a pattern at the root. So a folder pattern that
 * holds at any depth (`**\/node_modules/`) is written `node_modules/`, and one that holds at a
 * package's root only (`dist/`, `build/`, `vendor/`...) is written once per package folder
 * given, anchored (`/dist/`, `/apps/api/dist/`), never at any depth: `packages/build/src/` or
 * `src/vendor/` stay read. What graphify still reads that the defaults leave out (a `dist/` of a
 * package not listed), `importGraphify` drops.
 */
export function defaultGraphifyIgnore(packageFolders: readonly string[] = ['']): string {
  const { generated, vendored, tooling } = DEFAULT_EXCLUDED_PATHS
  const folders = [...packageFolders]
    .filter((folder) => !IGNORE_SPECIAL.test(folder) && ![...folder].some(isControlCharacter))
    .sort(compare)
  const lines = new Set<string>()
  for (const pattern of [...generated, ...vendored, ...tooling]) {
    if (!pattern.endsWith('/')) continue
    if (pattern.startsWith('**/')) {
      lines.add(pattern.slice(3))
      continue
    }
    if (pattern.slice(0, -1).includes('/')) continue
    for (const folder of folders) {
      lines.add(`/${folder === '' ? '' : `${folder}/`}${pattern}`)
    }
  }
  return `${[...lines].join('\n')}\n`
}

const graphifyNode = z.looseObject({
  id: z.string(),
  label: z.string().optional(),
  source_file: z.string().nullish(),
  source_location: z.string().nullish(),
  file_type: z.string().nullish(),
  community: z.number().nullish(),
  type: z.string().nullish(),
  external: z.boolean().nullish(),
  _callable_class: z.boolean().nullish(),
})
type GraphifyNode = z.infer<typeof graphifyNode>

const graphifyEdge = z.looseObject({
  source: z.string(),
  target: z.string(),
  relation: z.string(),
  confidence: z.string().nullish(),
  context: z.string().nullish(),
})
type GraphifyEdge = z.infer<typeof graphifyEdge>

const graphifyGraph = z.looseObject({
  graph: z.looseObject({
    schema_version: z.unknown(),
    graphify_version: z.string().optional(),
  }),
  nodes: z.array(z.unknown()),
  links: z.array(z.unknown()).optional(),
  edges: z.array(z.unknown()).optional(),
})

const RELATIONS: Record<string, CodeEdgeKind> = {
  contains: 'contains',
  method: 'contains',
  case_of: 'contains',
  imports: 'imports',
  imports_from: 'imports',
  re_exports: 'imports',
  dynamic_import: 'imports',
  calls: 'calls',
  indirect_call: 'calls',
  extends: 'extends',
  inherits: 'extends',
  implements: 'implements',
  references: 'references',
}

/** Files graphify reads as code although they hold no code symbol worth mapping. */
const DATA_FILE = /\.(?:json|jsonc|ya?ml|toml|lock|md|mdx|txt|csv|ini|env)$/i

/**
 * `exclude` and `include` (see `excluded-paths.ts`) leave tests, generated and vendored code out
 * by default: their nodes are dropped with every edge that touches them, and so is an outside
 * package only they import.
 */
export type GraphifyImportOptions = PathFilter & {
  /** Stripped from the start of absolute paths, when graphify ran with absolute paths. */
  root?: string
  repository?: string
  branch?: string
  commit?: string
  generatedAt?: string
  /** Folder names left out wherever they appear, besides `exclude`. Default: none. */
  ignoredFolders?: readonly string[]
  /**
   * The repository's import aliases and declared packages (`importAliasesFrom`). graphify
   * resolves the aliases it finds in tsconfig and package.json files by itself; one it missed
   * reaches the graph as an outside package named after the alias's first segment
   * (`#app/users/x` as `ref_app`), the rest of the specifier lost. With the aliases, such an
   * import links to its file when only one file of the repository can be meant, and is dropped
   * when several can. When the label may be a real package's (a Node built-in, a declared
   * dependency, or an alias whose prefix graphify erased down to one segment, `@/http` read like
   * `http`), the outside package stays as graphify wrote it.
   */
  aliases?: ImportAliases
}

export type GraphifyImportResult =
  | {
      ok: true
      map: CodeMap
      /**
       * Graphify nodes of the paths left out (tests, generated and vendored code, ignored
       * folders: `exclude`, `include`, `ignoredFolders`), counted apart so that a user can tell
       * why they are missing.
       */
      excluded: number
      /** What else was dropped: graphify nodes and edges with no place in the map. */
      skipped: { nodes: number; edges: number }
    }
  | { ok: false; problems: string[] }

/** Strips control characters and cuts a name to the map's limit. */
export function cleanName(value: string): string {
  return [...value]
    .map((char) => (isControlCharacter(char) ? ' ' : char))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CODE_MAP_LIMITS.name)
}

function lineOf(location: string | null | undefined): number | undefined {
  const match = location ? /^L(\d+)/.exec(location) : null
  const line = match ? Number(match[1]) : 0
  return line > 0 ? line : undefined
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** The module name of an import graphify could not resolve: `ref_adonisjs_core` → `adonisjs_core`. */
function moduleName(node: GraphifyNode): string {
  return cleanName((node.label ?? node.id).replace(/^ref_/, ''))
}

/**
 * A package from outside the repository. Without a manifest graphify names it `ref_<name>` and
 * flags it external; with one, it reads the manifest and keeps the real name as the label.
 */
function isModule(node: GraphifyNode): boolean {
  return (
    node.external === true ||
    node.type === 'external' ||
    node.type === 'module' ||
    node.id.startsWith('ref_')
  )
}

/** A repository-relative path, or `null` when the path points outside the repository. */
function repoPathOf(raw: string, root: string | undefined): string | null {
  let path = raw.replaceAll('\\', '/')
  if (root) {
    const prefix = root.replaceAll('\\', '/').replace(/\/+$/, '')
    if (path.startsWith(`${prefix}/`)) path = path.slice(prefix.length + 1)
  }
  path = path.replace(/^(?:\.\/)+/, '')
  return path.length <= CODE_MAP_LIMITS.path && isRepoPath(path) ? path : null
}

type Classified = { node: GraphifyNode; kind: CodeNodeKind; name: string; path?: string }

/** A node of a path the options leave out: dropped, and what only it used is dropped too. */
const EXCLUDED = 'excluded'

function classify(
  node: GraphifyNode,
  options: GraphifyImportOptions,
): Classified | typeof EXCLUDED | null {
  if (isModule(node)) {
    const name = moduleName(node)
    return name ? { node, kind: 'module', name } : null
  }
  if (node.file_type && node.file_type !== 'code') return null
  if (!node.source_file) return null
  const path = repoPathOf(node.source_file, options.root)
  if (!path || DATA_FILE.test(path)) return null
  const ignored = options.ignoredFolders ?? []
  if (path.split('/').some((segment) => ignored.includes(segment))) return EXCLUDED
  if (isExcludedPath(path, options)) return EXCLUDED

  const label = node.label ?? ''
  const location = node.source_location ?? ''
  // A file's label is its name, or a longer end of its path when two files share a name.
  if ((path === label || path.endsWith(`/${label}`)) && (location === '' || location === 'L1')) {
    return { node, kind: 'file', name: cleanName(basename(path)), path }
  }
  const method = /^\.(.+)\(\)$/.exec(label)
  if (method?.[1]) return { node, kind: 'method', name: cleanName(method[1]), path }
  const fn = /^(.+)\(\)$/.exec(label)
  if (fn?.[1]) return { node, kind: 'function', name: cleanName(fn[1]), path }
  const name = cleanName(label)
  if (!name) return null
  return { node, kind: node._callable_class ? 'class' : 'variable', name, path }
}

function parseItems<T>(schema: z.ZodType<T>, items: readonly unknown[]): [T[], number] {
  const parsed: T[] = []
  let invalid = 0
  for (const item of items) {
    const result = schema.safeParse(item)
    if (result.success) parsed.push(result.data)
    else invalid += 1
  }
  return [parsed, invalid]
}

/** An import graphify could not resolve: its label is still its id, `ref_<specifier>`. */
function isUnresolvedImport(node: GraphifyNode): boolean {
  const label = node.label ?? node.id
  return label === 'ref' || label.startsWith('ref_')
}

/**
 * Points the imports graphify left unresolved through an alias at the file they name (see
 * `GraphifyImportOptions.aliases`); one that may name several files is dropped. `aliased` lists
 * the outside packages that some of these imports pointed at.
 */
function resolveAliases(
  edges: GraphifyEdge[],
  classified: ReadonlyMap<string, Classified>,
  aliases: ImportAliases | undefined,
): { edges: GraphifyEdge[]; aliased: Set<string> } {
  const aliased = new Set<string>()
  if (!aliases || aliases.aliases.length === 0) return { edges, aliased }
  const fileIds = new Map<string, string>()
  for (const [id, item] of classified) {
    if (item.kind === 'file' && item.path !== undefined) fileIds.set(item.path, id)
  }
  const filesFor = aliasResolver(aliases, [...fileIds.keys()])
  const result: GraphifyEdge[] = []
  for (const edge of edges) {
    const target = classified.get(edge.target)
    const importer = classified.get(edge.source)?.path
    if (
      target?.kind !== 'module' ||
      importer === undefined ||
      RELATIONS[edge.relation] !== 'imports' ||
      !isUnresolvedImport(target.node)
    ) {
      result.push(edge)
      continue
    }
    const files = filesFor(importer, target.node.label ?? target.node.id)
    const file = files.length === 1 ? fileIds.get(files[0] as string) : undefined
    if (files.length > 0) aliased.add(edge.target)
    if (files.length === 0) result.push(edge)
    else if (file !== undefined) result.push({ ...edge, target: file })
  }
  return { edges: result, aliased }
}

/**
 * Drops the outside packages left with no link to the map: the ones only excluded code imported,
 * and the "packages" that were aliases of the repository. A package no kept code imports but that
 * nothing excluded imported either (declared in a manifest) stays, as before.
 */
function dropOrphanedModules(
  edges: readonly GraphifyEdge[],
  classified: Map<string, Classified>,
  excluded: ReadonlySet<string>,
  aliased: ReadonlySet<string>,
) {
  const linked = new Set<string>()
  const orphaned = new Set<string>(aliased)
  for (const edge of edges) {
    for (const [self, other] of [
      [edge.source, edge.target],
      [edge.target, edge.source],
    ] as const) {
      if (classified.get(self)?.kind !== 'module') continue
      const neighbour = classified.get(other)
      if (excluded.has(other)) orphaned.add(self)
      else if (neighbour && neighbour.kind !== 'module') linked.add(self)
    }
  }
  for (const id of orphaned) if (!linked.has(id)) classified.delete(id)
}

/**
 * Turns graphify's `graph.json` (already parsed from JSON) into a `CodeMap` of the current
 * version, entry points included. Refuses an unknown `schema_version` and a graph over the map's
 * limits; drops what has no place in a map (documents, configuration files, ignored folders,
 * excluded paths, unresolved names).
 */
export function importGraphify(
  value: unknown,
  options: GraphifyImportOptions = {},
): GraphifyImportResult {
  const envelope = graphifyGraph.safeParse(value)
  if (!envelope.success) {
    return { ok: false, problems: ['Not a graphify graph.json: expected graph, nodes and links'] }
  }
  const graph = envelope.data
  const patternProblems = [...(options.exclude ?? []), ...(options.include ?? [])]
    .map(pathPatternProblem)
    .filter((problem): problem is string => problem !== undefined)
  if (patternProblems.length > 0) return { ok: false, problems: patternProblems }
  const schemaVersion = graph.graph.schema_version
  if (schemaVersion !== GRAPHIFY_SCHEMA_VERSION) {
    return {
      ok: false,
      problems: [
        `Unsupported graphify schema_version ${JSON.stringify(schemaVersion ?? null)}: this ` +
          `importer reads version ${GRAPHIFY_SCHEMA_VERSION} (graphifyy ${GRAPHIFY_TESTED_VERSION}).`,
      ],
    }
  }
  const rawEdges = graph.links ?? graph.edges ?? []
  if (graph.nodes.length > CODE_MAP_LIMITS.nodes) {
    return {
      ok: false,
      problems: [`Too many nodes: ${graph.nodes.length}, at most ${CODE_MAP_LIMITS.nodes}.`],
    }
  }
  if (rawEdges.length > CODE_MAP_LIMITS.edges) {
    return {
      ok: false,
      problems: [`Too many links: ${rawEdges.length}, at most ${CODE_MAP_LIMITS.edges}.`],
    }
  }

  const [nodes, invalidNodes] = parseItems(graphifyNode, graph.nodes)
  const [edges, invalidEdges] = parseItems(graphifyEdge, rawEdges)
  const byId = new Map(nodes.map((node) => [node.id, node]))

  const classified = new Map<string, Classified>()
  const excluded = new Set<string>()
  for (const node of nodes) {
    const item = classify(node, options)
    if (item === EXCLUDED) excluded.add(node.id)
    else if (item) classified.set(node.id, item)
  }
  const { edges: resolvedEdges, aliased } = resolveAliases(edges, classified, options.aliases)
  dropOrphanedModules(resolvedEdges, classified, excluded, aliased)

  // A method's key names its class: graphify links them with a `method` edge.
  const classOf = new Map<string, string>()
  for (const edge of resolvedEdges) {
    const owner = classified.get(edge.source)
    if (edge.relation === 'method' && owner?.kind === 'class') classOf.set(edge.target, owner.name)
  }

  const keyOf = new Map<string, string>()
  const used = new Set<string>()
  const result: CodeNode[] = []
  const ordered = [...classified.values()].sort((a, b) => compare(a.node.id, b.node.id))
  for (const item of ordered) {
    const { node, kind, path } = item
    const owner = kind === 'method' ? classOf.get(node.id) : undefined
    const name = owner ? cleanName(`${owner}.${item.name}`) : item.name
    const line = lineOf(node.source_location)
    let key: string
    if (kind === 'module') key = `module:${name}`
    else if (kind === 'file') key = path as string
    else key = `${path}#${name}`
    if (kind === 'module' && used.has(key)) {
      // The same package, seen from the code and from the manifest: one node.
      keyOf.set(node.id, key)
      continue
    }
    if (used.has(key) && line !== undefined) key = `${key}@L${line}`
    for (let suffix = 2; used.has(key); suffix += 1) key = `${key.replace(/~\d+$/, '')}~${suffix}`
    used.add(key)
    keyOf.set(node.id, key)

    const codeNode: CodeNode = { key, name, kind }
    if (path !== undefined) codeNode.path = path
    if (line !== undefined && kind !== 'file' && kind !== 'module') codeNode.line = line
    if (typeof node.community === 'number' && Number.isInteger(node.community)) {
      if (node.community >= 0) codeNode.community = node.community
    }
    result.push(codeNode)
  }

  const nodeByKey = new Map(result.map((node) => [node.key, node]))
  const annotations = new Map<string, Set<string>>()
  const edgeByPair = new Map<string, CodeEdge>()
  // Imports through an alias that matched several files are not edges any more: counted here.
  let skippedEdges = invalidEdges + edges.length - resolvedEdges.length
  for (const edge of resolvedEdges) {
    const from = keyOf.get(edge.source)
    if (edge.relation === 'references' && edge.context === 'decorator') {
      const target = byId.get(edge.target)
      const annotation = target ? cleanName((target.label ?? '').replace(/\(\)$/, '')) : ''
      if (from && annotation) {
        const set = annotations.get(from) ?? new Set<string>()
        set.add(annotation)
        annotations.set(from, set)
      } else skippedEdges += 1
      continue
    }
    const to = keyOf.get(edge.target)
    const kind = RELATIONS[edge.relation]
    if (!from || !to || !kind || from === to) {
      skippedEdges += 1
      continue
    }
    const confidence: CodeConfidence = edge.confidence === 'EXTRACTED' ? 'extracted' : 'inferred'
    const pair = `${from}\u0000${to}\u0000${kind}`
    const known = edgeByPair.get(pair)
    if (known) {
      if (confidence === 'extracted') known.confidence = 'extracted'
      skippedEdges += 1
      continue
    }
    edgeByPair.set(pair, { from, to, kind, confidence })
  }
  for (const [key, set] of annotations) {
    const node = nodeByKey.get(key)
    if (node) node.annotations = [...set].sort(compare).slice(0, CODE_MAP_LIMITS.annotations)
  }

  result.sort((a, b) => compare(a.key, b.key))
  const codeEdges = [...edgeByPair.values()].sort(
    (a, b) => compare(a.from, b.from) || compare(a.to, b.to) || compare(a.kind, b.kind),
  )

  const header: CodeMap['header'] = {
    version: CODE_MAP_VERSION,
    extractor: { name: 'graphify', version: cleanName(graph.graph.graphify_version ?? 'unknown') },
    nodeCount: result.length,
    edgeCount: codeEdges.length,
  }
  if (options.repository) header.repository = options.repository
  if (options.branch) header.branch = options.branch
  if (options.commit) header.commit = options.commit
  if (options.generatedAt) header.generatedAt = options.generatedAt

  return {
    ok: true,
    map: detectEntryPoints({ header, nodes: result, edges: codeEdges }),
    excluded: excluded.size,
    skipped: {
      nodes: nodes.length - result.length - excluded.size + invalidNodes,
      edges: skippedEdges,
    },
  }
}
