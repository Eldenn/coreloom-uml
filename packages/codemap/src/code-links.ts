import {
  CODE_MAP_LIMITS,
  type CodeMap,
  type CodeNode,
  type CodeNodeKind,
  compare,
  dirname,
  isControlCharacter,
  isRepoPath,
  within,
} from './code-map.ts'

/*
 * Links from the elements of an architecture model to the code that realizes them, read against a
 * code map without a model: pure functions, same input, same output.
 *
 * A pattern is a code key of format version 2: an application `app:<folder>` (`app:.` at the
 * root), a business domain `domain:<folder>`, or a file (its path, no `#`). A pattern is held by
 * an owner (the API's element id): a node of the map gets at most one owner (`codeOwners`).
 */

/** The kinds of pattern: an application's folder, a domain's folder, one file. */
export const CODE_PATTERN_KINDS = ['app', 'domain', 'file'] as const
export type CodePatternKind = (typeof CODE_PATTERN_KINDS)[number]

export type CodePattern =
  | { kind: 'app' | 'domain'; folder: string }
  | { kind: 'file'; path: string }

/** A pattern held by an owner. */
export type CodeLink<Owner extends string | number> = { owner: Owner; pattern: string }

/**
 * Who a node of the map belongs to, through which pattern: `path` when the node lies inside the
 * pattern (its folder, its file), `edge` when it is reached from covered code.
 */
export type CodeOwnership<Owner extends string | number> = {
  owner: Owner
  pattern: string
  through: 'path' | 'edge'
}

/**
 * The kinds a pattern covers by their `path`: the code as written, and the domains and
 * applications (their folder). A route, a table, a column and an outside service are covered
 * through the edges from covered code only, even when they have a path (where they are declared);
 * a `module` (an outside package) never is.
 */
const PATH_KINDS: ReadonlySet<CodeNodeKind> = new Set([
  'file',
  'class',
  'function',
  'method',
  'variable',
  'validator',
  'guard',
  'domain',
  'app',
])

/** The edges from covered code that cover their end, by the kind of that end. */
const COVERING_EDGES: Readonly<Partial<Record<CodeNodeKind, readonly string[]>>> = {
  route: ['serves'],
  table: ['reads', 'writes'],
  external: ['calls'],
}

/** `app:` and `domain:` followed by their folder. */
const FOLDER_PREFIXES = { app: 'app:', domain: 'domain:' } as const

/**
 * The pattern read, or null when it is not one: an `app:` or `domain:` key whose folder is a
 * relative path of the repository (`app:.` for the root application), or a file's path (no `#`,
 * no `kind:` prefix). No `..` or `.` segment, no absolute path, no backslash, no control or format
 * character, at most `CODE_MAP_LIMITS.key` long.
 */
export function parseCodePattern(pattern: string): CodePattern | null {
  if (pattern.length === 0 || pattern.length > CODE_MAP_LIMITS.key) return null
  for (const kind of ['app', 'domain'] as const) {
    const prefix = FOLDER_PREFIXES[kind]
    if (!pattern.startsWith(prefix)) continue
    const folder = pattern.slice(prefix.length)
    if (kind === 'app' && folder === '.') return { kind, folder: '' }
    return isRepoPath(folder) ? { kind, folder } : null
  }
  // Any other `kind:` key (`route:`, `table:`, `external:`, `module:`, `system:`), a symbol
  // (`path#Name`) and a drive letter are not a file's path.
  if (/^[A-Za-z][\w-]*:/.test(pattern) || pattern.includes('#')) return null
  return isRepoPath(pattern) ? { kind: 'file', path: pattern } : null
}

/** Why `pattern` is refused, in one English sentence, or undefined when it is a pattern. */
export function codePatternProblem(pattern: string): string | undefined {
  if (pattern.length > CODE_MAP_LIMITS.key) {
    return `A code pattern is at most ${CODE_MAP_LIMITS.key} characters long.`
  }
  if ([...pattern].some(isControlCharacter)) {
    return 'A code pattern holds no control or format character.'
  }
  if (parseCodePattern(pattern)) return undefined
  return 'A code pattern is app:<folder>, domain:<folder> or the path of a file, relative to the repository, without .. or a backslash.'
}

/** The path a node is covered by: its own, or the root for an application at the root. */
function nodePath(node: Pick<CodeNode, 'kind' | 'path'>): string | undefined {
  if (!PATH_KINDS.has(node.kind)) return undefined
  return node.path ?? (node.kind === 'app' ? '' : undefined)
}

/** The kinds that are folders: a file pattern never covers them, even one naming their folder. */
const FOLDER_KINDS: ReadonlySet<CodeNodeKind> = new Set(['app', 'domain'])

/**
 * Whether the pattern covers the node by its path: a node inside the folder of an `app:` or
 * `domain:` pattern (the domain or application itself included), or a file pattern's file and its
 * symbols, never an application or a domain (a file pattern naming a folder, `apps/api` for
 * `app:apps/api`, covers no folder). A route, a table, a column, an outside service and a package
 * never are (`codeOwners` covers the first four through edges).
 */
export function matchCodePattern(
  pattern: CodePattern,
  node: Pick<CodeNode, 'kind' | 'path'>,
): boolean {
  const path = nodePath(node)
  if (path === undefined) return false
  if (pattern.kind === 'file') return !FOLDER_KINDS.has(node.kind) && path === pattern.path
  return within(path, pattern.folder)
}

/** The owner of a pattern, indexed so that a path finds its deepest pattern in O(depth). */
type PatternIndex<Owner extends string | number> = {
  files: ReadonlyMap<string, CodeLink<Owner>>
  folders: ReadonlyMap<string, CodeLink<Owner>>
}

/**
 * The patterns by path. Two links of one pattern (the API refuses it) keep the smallest owner;
 * `app:` and `domain:` of the same folder keep the domain, the narrower of the two.
 */
function indexPatterns<Owner extends string | number>(
  links: readonly CodeLink<Owner>[],
): PatternIndex<Owner> {
  const files = new Map<string, CodeLink<Owner>>()
  const folders = new Map<string, CodeLink<Owner> & { kind: 'app' | 'domain' }>()
  for (const link of links) {
    const pattern = parseCodePattern(link.pattern)
    if (!pattern) continue
    if (pattern.kind === 'file') {
      const held = files.get(pattern.path)
      if (!held || link.owner < held.owner) files.set(pattern.path, link)
      continue
    }
    const held = folders.get(pattern.folder)
    const wins =
      !held ||
      (pattern.kind === 'domain' && held.kind === 'app') ||
      (pattern.kind === held.kind && link.owner < held.owner)
    if (wins) folders.set(pattern.folder, { ...link, kind: pattern.kind })
  }
  return { files, folders }
}

/**
 * The deepest pattern covering `path`: its file pattern first (only for a file or a symbol:
 * `isFolder` false), then the nearest folder up.
 */
function deepestLink<Owner extends string | number>(
  index: PatternIndex<Owner>,
  path: string,
  isFolder: boolean,
): CodeLink<Owner> | undefined {
  const file = isFolder ? undefined : index.files.get(path)
  if (file) return file
  let folder = path
  for (;;) {
    const link = index.folders.get(folder)
    if (link) return link
    if (folder === '') return undefined
    folder = dirname(folder)
  }
}

/**
 * The owner of a folder of the repository by its path alone (`''` for the root): the deepest
 * `app:` or `domain:` pattern holding it, as `codeOwners` gives the map's application or domain of
 * that folder; a file pattern never covers a folder. For the folder nodes of the code graph (an
 * application, a domain, a folder module), answered without reading the map.
 */
export function pathOwner<Owner extends string | number>(
  links: readonly CodeLink<Owner>[],
  path: string,
): CodeOwnership<Owner> | undefined {
  const link = deepestLink(indexPatterns(links), path, true)
  return link && { owner: link.owner, pattern: link.pattern, through: 'path' }
}

/**
 * `pathOwner` for many paths of one set of links: the links are indexed once and each path's
 * answer is kept, so N paths cost O(N × depth) in all, never O(N × links) (`pathOwner` indexes the
 * links on each call). For what reads a map path by path: the architecture drift.
 */
export function ownerFinder<Owner extends string | number>(
  links: readonly CodeLink<Owner>[],
): (path: string) => CodeOwnership<Owner> | undefined {
  const index = indexPatterns(links)
  const answers = new Map<string, CodeOwnership<Owner> | undefined>()
  return (path) => {
    if (answers.has(path)) return answers.get(path)
    const link = deepestLink(index, path, true)
    const owner: CodeOwnership<Owner> | undefined = link && {
      owner: link.owner,
      pattern: link.pattern,
      through: 'path',
    }
    answers.set(path, owner)
    return owner
  }
}

/**
 * The owner of every node of the map the links cover, at most one each:
 * - a node with a path (code, a domain, an application) belongs to the deepest pattern covering
 *   it (`matchCodePattern`): for a file or a symbol, its file pattern before any folder; then the
 *   longest folder; for one folder held as both `app:` and `domain:`, the domain;
 * - a route (`serves`), a table (`reads`, `writes`) and an outside service (`calls`) belong to the
 *   owner of the covered code those edges come from; when several owners reach one, the owner with
 *   the most such edges wins, then the smallest owner (`<` on the owners), and its pattern is the
 *   smallest of the winner's that reach it;
 * - a column belongs to its table's owner (through `contains`);
 * - a package (`module`) belongs to no one.
 * Nothing depends on the order of the nodes, the edges or the links.
 */
export function codeOwners<Owner extends string | number>(
  map: CodeMap,
  links: readonly CodeLink<Owner>[],
): Map<string, CodeOwnership<Owner>> {
  const owners = new Map<string, CodeOwnership<Owner>>()
  if (links.length === 0) return owners
  const index = indexPatterns(links)
  const kindOf = new Map<string, CodeNodeKind>()
  for (const node of map.nodes) {
    kindOf.set(node.key, node.kind)
    const path = nodePath(node)
    if (path === undefined) continue
    const link = deepestLink(index, path, FOLDER_KINDS.has(node.kind))
    if (link) owners.set(node.key, { owner: link.owner, pattern: link.pattern, through: 'path' })
  }

  // Votes of covered code for each route, table and outside service it reaches.
  const votes = new Map<string, Map<Owner, { count: number; pattern: string }>>()
  const columns: { table: string; column: string }[] = []
  for (const edge of map.edges) {
    const toKind = kindOf.get(edge.to)
    if (toKind === undefined) continue
    if (edge.kind === 'contains' && toKind === 'column' && kindOf.get(edge.from) === 'table') {
      columns.push({ table: edge.from, column: edge.to })
      continue
    }
    if (!COVERING_EDGES[toKind]?.includes(edge.kind)) continue
    const from = owners.get(edge.from)
    if (from?.through !== 'path') continue
    const tally = votes.get(edge.to) ?? new Map<Owner, { count: number; pattern: string }>()
    const vote = tally.get(from.owner)
    if (vote) {
      vote.count += 1
      if (compare(from.pattern, vote.pattern) < 0) vote.pattern = from.pattern
    } else tally.set(from.owner, { count: 1, pattern: from.pattern })
    votes.set(edge.to, tally)
  }
  for (const [key, tally] of votes) {
    let best: { owner: Owner; count: number; pattern: string } | undefined
    for (const [owner, vote] of tally) {
      if (!best || vote.count > best.count || (vote.count === best.count && owner < best.owner)) {
        best = { owner, ...vote }
      }
    }
    if (best) owners.set(key, { owner: best.owner, pattern: best.pattern, through: 'edge' })
  }
  for (const { table, column } of columns) {
    const owner = owners.get(table)
    if (owner) owners.set(column, { ...owner, through: 'edge' })
  }
  return owners
}

/**
 * The part of a map that `codeOwners` reads to cover routes, tables, columns and outside services:
 * the covering edges (`serves` to a route, `reads`/`writes` to a table, `calls` to an outside
 * service, `contains` from a table to a column) and the nodes at their ends. `codeOwners` of the
 * slice gives those nodes the owners it gives them on the whole map (a vote depends only on the
 * covered code's own path), so a caller may keep the slice of a large map instead of the map.
 */
export function edgeCoverageSlice(map: CodeMap): CodeMap {
  const byKey = new Map(map.nodes.map((node) => [node.key, node]))
  const keys = new Set<string>()
  const edges = map.edges.filter((edge) => {
    const to = byKey.get(edge.to)?.kind
    const from = byKey.get(edge.from)?.kind
    if (to === undefined || from === undefined) return false
    const kept =
      COVERING_EDGES[to]?.includes(edge.kind) === true ||
      (edge.kind === 'contains' && to === 'column' && from === 'table')
    if (kept) {
      keys.add(edge.from)
      keys.add(edge.to)
    }
    return kept
  })
  const nodes = map.nodes.filter((node) => keys.has(node.key))
  return {
    ...map,
    header: { ...map.header, nodeCount: nodes.length, edgeCount: edges.length },
    nodes,
    edges,
  }
}

/** An element of the model, as suggestions read it. */
export type SuggestableElement<Owner extends string | number> = {
  owner: Owner
  key: string
  label: string
  /** The model's kind: `container`, `component`… */
  kind: string
}

/** A link worth proposing: the element (`owner`), the code key, and what matched. */
export type CodeLinkSuggestion<Owner extends string | number> = {
  owner: Owner
  elementKey: string
  codeKey: string
  kind: 'app' | 'domain'
  /** The element's key matched the folder's name, or its label did. */
  reason: 'key' | 'label'
}

/** The element kinds a `domain` is suggested for, and those an `app` is. */
const DOMAIN_ELEMENT_KINDS: ReadonlySet<string> = new Set(['container', 'component'])
const APP_ELEMENT_KINDS: ReadonlySet<string> = new Set(['container'])

/** A name compared without case or separators: `user-accounts`, `user_accounts`, "User Accounts". */
function normalizedName(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
}

const lastSegment = (folder: string) => folder.slice(folder.lastIndexOf('/') + 1)

/** What a walk of `suggestCodeLinks` found: at most `limit`, and whether it stopped early. */
export type CodeLinkSuggestions<Owner extends string | number> = {
  suggestions: CodeLinkSuggestion<Owner>[]
  truncated: boolean
}

const byOwner = <Owner extends string | number>(a: Owner, b: Owner) => (a < b ? -1 : a > b ? 1 : 0)

/** Groups items by a name, each name computed once; empty names are left out. */
function groupBy<T>(items: readonly T[], name: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = name(item)
    if (key === '') continue
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

/**
 * Links proposed by name, without a model: a `domain` whose folder's last segment, normalized
 * (`normalizedName`), equals the normalized key or label of a container or a component
 * (`payments` ↔ "Payments", `user-accounts` ↔ `user_accounts`), and an `app` whose folder's last
 * segment equals a container's normalized key (`apps/api` ↔ `api`; never the root application).
 * Never a pattern some link already holds, and never to an element that already holds a pattern of
 * that kind (`app:` or `domain:`) whose folder has the same normalized name. Sorted by code key,
 * then element key, then owner; at most `limit`, `truncated` when there were more.
 *
 * Linear in the nodes, elements and links (plus sorting): each name is normalized once, the
 * elements are grouped by normalized key and label, the matches of one name are listed once, and
 * the walk of the nodes (by key) stops at the first suggestion past `limit`.
 */
export function suggestCodeLinks<Owner extends string | number>(
  map: CodeMap,
  elements: readonly SuggestableElement<Owner>[],
  links: readonly CodeLink<Owner>[],
  limit: number,
): CodeLinkSuggestions<Owner> {
  const held = new Set(links.map((link) => link.pattern))
  const namesHeld = new Set<string>()
  for (const link of links) {
    const pattern = parseCodePattern(link.pattern)
    if (!pattern || pattern.kind === 'file') continue
    namesHeld.add(
      JSON.stringify([link.owner, pattern.kind, normalizedName(lastSegment(pattern.folder))]),
    )
  }
  const sorted = [...elements].sort((a, b) => compare(a.key, b.key) || byOwner(a.owner, b.owner))
  const byKey = groupBy(sorted, (element) => normalizedName(element.key))
  const byLabel = groupBy(sorted, (element) => normalizedName(element.label))

  /** The suggestions of one name for one kind of node, sorted, computed once per name. */
  const matches = new Map<
    string,
    { element: SuggestableElement<Owner>; reason: 'key' | 'label' }[]
  >()
  const matchesOf = (kind: 'app' | 'domain', name: string) => {
    const id = `${kind}\u0000${name}`
    const found = matches.get(id)
    if (found) return found
    const kinds = kind === 'app' ? APP_ELEMENT_KINDS : DOMAIN_ELEMENT_KINDS
    const byElement = new Map<SuggestableElement<Owner>, 'key' | 'label'>()
    for (const element of byKey.get(name) ?? []) byElement.set(element, 'key')
    if (kind === 'domain') {
      for (const element of byLabel.get(name) ?? []) {
        if (!byElement.has(element)) byElement.set(element, 'label')
      }
    }
    const listed = [...byElement]
      .filter(
        ([element]) =>
          kinds.has(element.kind) && !namesHeld.has(JSON.stringify([element.owner, kind, name])),
      )
      .map(([element, reason]) => ({ element, reason }))
      .sort(
        (a, b) =>
          compare(a.element.key, b.element.key) || byOwner(a.element.owner, b.element.owner),
      )
    matches.set(id, listed)
    return listed
  }

  const nodes = map.nodes
    .filter(
      (node): node is typeof node & { kind: 'app' | 'domain'; path: string } =>
        (node.kind === 'app' || node.kind === 'domain') &&
        node.path !== undefined &&
        !held.has(node.key),
    )
    .sort((a, b) => compare(a.key, b.key))
  const suggestions: CodeLinkSuggestion<Owner>[] = []
  for (const node of nodes) {
    const name = normalizedName(lastSegment(node.path))
    if (name === '') continue
    for (const { element, reason } of matchesOf(node.kind, name)) {
      if (suggestions.length === limit) return { suggestions, truncated: true }
      suggestions.push({
        owner: element.owner,
        elementKey: element.key,
        codeKey: node.key,
        kind: node.kind,
        reason,
      })
    }
  }
  return { suggestions, truncated: false }
}
