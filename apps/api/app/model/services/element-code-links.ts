import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  type CodeLink,
  type CodeMap as CodeMapValue,
  type CodeNodeKind,
  codeOwners,
  codePatternProblem,
  compare,
  edgeCoverageSlice,
  type GraphNode,
  pathOwner,
  suggestCodeLinks,
} from '@coreloom-uml/codemap'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import type CodeMap from '#app/code-maps/models/code-map'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { readCodeMapFile } from '#app/code-maps/services/code-map-storage'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import {
  EDGE_SLICE_CACHE_LIMITS,
  MODEL_CODE_LINK_LIMITS,
  ModelCodeLinkErrorCode,
  ModelCodeLinkMatch,
} from '#app/model/constants/model'
import ModelElement from '#app/model/models/model-element'
import ModelElementCodeLink from '#app/model/models/model-element-code-link'
import { modelEnabled } from '#app/model/services/model-flag'
import { SizedPromiseCache } from '#app/model/services/sized-promise-cache'
import type {
  ModelCodeCandidatesOutput,
  ModelCodeCoverageOutput,
  ModelCodeLinkSuggestionsOutput,
  ModelCodeLinksOutput,
} from '#app/model/validators/model-output'
import Project from '#app/projects/models/project'
import type User from '#app/users/models/user'

/*
 * Links from the elements of a project's architecture model to its code
 * (`model_element_code_links`). This file is the only writer of that table (the element's sheet
 * through `PUT …/code-links`, an accepted `link_code` of an architecture proposal, and the import
 * of an export file), and it reads them against the project's newest ready code map with the pure
 * functions of `packages/codemap` (`codeOwners`, `pathOwner`, `suggestCodeLinks`): no model call.
 *
 * A pattern is a code key of format version 2 (`app:<folder>`, `domain:<folder>` or a file's
 * path), stored with `match = 'exact'`. An element holds at most `MODEL_CODE_LINK_LIMITS.perElement`
 * of them, two elements of a project never hold the same one (checked under the project's row
 * lock, the first lock of every write under the model: the table has no unique index across
 * elements), and nested patterns are allowed: the deepest covers a node. Deleting an element
 * deletes its links (cascade); a key change leaves them, since they hold the element's id.
 */

/** Every code link route answers 404 unless `architecture-agents`, `architecture-model` and `code-maps` are all on. */
export async function codeLinksEnabled(user: User): Promise<boolean> {
  return (
    (await isFeatureEnabled(FeatureFlagKey.ArchitectureAgents, user)) &&
    (await modelEnabled(user)) &&
    (await isFeatureEnabled(FeatureFlagKey.CodeMaps, user))
  )
}

/** Why a set of patterns was refused: an English sentence and the pattern (`patterns.<index>`). */
export type CodeLinkRefusal = { message: string; field: string; code: ModelCodeLinkErrorCode }

export type CodeLinksWriteResult =
  | { ok: true }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'invalid'; refusal: CodeLinkRefusal }

/** Thrown inside a transaction to leave it with nothing written. */
class RefusedCodeLinks extends Error {
  constructor(readonly refusal: CodeLinkRefusal) {
    super(refusal.message)
  }
}

const field = (index: number) => `patterns.${index}`

const heldMessage = (holder: string) =>
  `The element ${holder} already holds this pattern: a pattern belongs to one element of the model.`

/** Locks the project row (the first lock of every write under the model); null when it is gone. */
async function lockProject(projectId: number, trx: TransactionClientContract) {
  return Project.query({ client: trx }).where('id', projectId).forUpdate().first()
}

/** The element of the project with this id, or null. */
function projectElement(projectId: number, elementId: number, client?: TransactionClientContract) {
  return ModelElement.query({ client }).where('projectId', projectId).where('id', elementId).first()
}

/** The patterns among `patterns` another element of the project holds, with its key. */
async function heldByOthers(
  projectId: number,
  elementId: number,
  patterns: readonly string[],
  trx: TransactionClientContract,
): Promise<Map<string, string>> {
  if (patterns.length === 0) return new Map()
  const rows: { pattern: string; key: string }[] = await trx
    .from('model_element_code_links as l')
    .join('model_elements as e', 'e.id', 'l.model_element_id')
    .where('l.project_id', projectId)
    .whereNot('l.model_element_id', elementId)
    .whereIn('l.code_key_pattern', [...patterns])
    .select('l.code_key_pattern as pattern', 'e.key as key')
  return new Map(rows.map((row) => [row.pattern, row.key]))
}

/**
 * Replaces the whole set of an element's patterns, in one transaction under the project's row
 * lock. Refused (`invalid`, nothing written) for a pattern `codePatternProblem` refuses or one
 * another element holds, named by its index in `patterns`; a pattern sent twice is kept once.
 * `not_found` when the element is not the project's.
 */
export async function setElementCodeLinks(
  project: Project,
  elementId: number,
  patterns: readonly (string | null)[],
  client?: TransactionClientContract,
): Promise<CodeLinksWriteResult> {
  const firstIndex = new Map<string, number>()
  for (const [index, sent] of patterns.entries()) {
    const pattern = sent ?? ''
    const problem = codePatternProblem(pattern)
    if (problem)
      return {
        ok: false,
        reason: 'invalid',
        refusal: {
          message: problem,
          field: field(index),
          code: ModelCodeLinkErrorCode.InvalidPattern,
        },
      }
    if (!firstIndex.has(pattern)) firstIndex.set(pattern, index)
  }
  const wanted = [...firstIndex.keys()]
  try {
    return await (client ?? db).transaction(async (trx): Promise<CodeLinksWriteResult> => {
      if (!(await lockProject(project.id, trx))) return { ok: false, reason: 'not_found' }
      const element = await projectElement(project.id, elementId, trx)
      if (!element) return { ok: false, reason: 'not_found' }
      const held = await heldByOthers(project.id, element.id, wanted, trx)
      for (const pattern of wanted) {
        const holder = held.get(pattern)
        if (holder !== undefined) {
          throw new RefusedCodeLinks({
            message: heldMessage(holder),
            field: field(firstIndex.get(pattern) ?? 0),
            code: ModelCodeLinkErrorCode.PatternHeld,
          })
        }
      }
      const kept = await ModelElementCodeLink.query({ client: trx })
        .where('modelElementId', element.id)
        .select('id', 'codeKeyPattern', 'match')
      const stays = (link: ModelElementCodeLink) =>
        link.match === ModelCodeLinkMatch.Exact && firstIndex.has(link.codeKeyPattern)
      const gone = kept.filter((link) => !stays(link)).map((link) => link.id)
      if (gone.length)
        await ModelElementCodeLink.query({ client: trx }).whereIn('id', gone).delete()
      const present = new Set(kept.filter(stays).map((link) => link.codeKeyPattern))
      await insertElementLinks(
        project,
        wanted
          .filter((pattern) => !present.has(pattern))
          .map((pattern) => ({ owner: element.id, pattern })),
        trx,
      )
      return { ok: true }
    })
  } catch (error) {
    if (error instanceof RefusedCodeLinks) {
      return { ok: false, reason: 'invalid', refusal: error.refusal }
    }
    throw error
  }
}

/** Rows sent in one INSERT: PostgreSQL takes at most 65,535 parameters in a statement. */
const LINKS_PER_INSERT = 1_000

/**
 * Adds exact links to elements of the project, as `projectCodeLinks` reads them. The caller has
 * checked the patterns (`codePatternProblem`, the limit, no pattern on two elements) and holds the
 * project's row lock, or made the project in `trx`.
 */
export async function insertElementLinks(
  project: Project,
  links: readonly CodeLink<number>[],
  trx: TransactionClientContract,
): Promise<void> {
  const now = new Date()
  const rows = links.map(({ owner, pattern }) => ({
    model_element_id: owner,
    project_id: project.id,
    user_id: project.userId,
    code_key_pattern: pattern,
    match: ModelCodeLinkMatch.Exact,
    created_at: now,
    updated_at: now,
  }))
  for (let start = 0; start < rows.length; start += LINKS_PER_INSERT) {
    await trx
      .insertQuery()
      .table('model_element_code_links')
      .multiInsert(rows.slice(start, start + LINKS_PER_INSERT))
  }
}

/** What adding one pattern to an element did, or why it could not. */
export type CodeLinkAddResult =
  | { ok: true; written: boolean }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'prefix' | 'invalid'; message: string }
  | { ok: false; reason: 'held' | 'full'; message: string }

/**
 * Adds one pattern to an element (an accepted `link_code` of an architecture proposal), in the
 * caller's transaction, under the project's row lock (taken again: a no-op when the caller holds
 * it). The same checks as `setElementCodeLinks`, plus: `prefix` is refused in this version, and an
 * element already at `MODEL_CODE_LINK_LIMITS.perElement` patterns is `full`. A pattern the element
 * holds already writes nothing (`written: false`).
 */
export async function addElementCodeLink(
  project: Project,
  elementId: number,
  pattern: string,
  match: string,
  trx: TransactionClientContract,
): Promise<CodeLinkAddResult> {
  if (match !== ModelCodeLinkMatch.Exact) {
    return {
      ok: false,
      reason: 'prefix',
      message: 'Only exact code patterns can be linked: app:<folder>, domain:<folder> or a file.',
    }
  }
  const problem = codePatternProblem(pattern)
  if (problem) return { ok: false, reason: 'invalid', message: problem }
  if (!(await lockProject(project.id, trx))) return { ok: false, reason: 'not_found' }
  const element = await projectElement(project.id, elementId, trx)
  if (!element) return { ok: false, reason: 'not_found' }
  const holder = (await heldByOthers(project.id, element.id, [pattern], trx)).get(pattern)
  if (holder !== undefined) return { ok: false, reason: 'held', message: heldMessage(holder) }
  const own = await ModelElementCodeLink.query({ client: trx })
    .where('modelElementId', element.id)
    .where('match', ModelCodeLinkMatch.Exact)
    .select('codeKeyPattern')
  if (own.some((link) => link.codeKeyPattern === pattern)) return { ok: true, written: false }
  if (own.length >= MODEL_CODE_LINK_LIMITS.perElement) {
    return {
      ok: false,
      reason: 'full',
      message: `An element holds at most ${MODEL_CODE_LINK_LIMITS.perElement} code patterns.`,
    }
  }
  await insertElementLinks(project, [{ owner: element.id, pattern }], trx)
  return { ok: true, written: true }
}

/** Every exact link of the project, as `codeOwners` reads them (the element's id as owner). */
export async function projectCodeLinks(projectId: number): Promise<CodeLink<number>[]> {
  const rows = await ModelElementCodeLink.query()
    .where('projectId', projectId)
    .where('match', ModelCodeLinkMatch.Exact)
    .orderBy('id', 'asc')
    .select('modelElementId', 'codeKeyPattern')
  return rows.map((row) => ({ owner: row.modelElementId, pattern: row.codeKeyPattern }))
}

/** The project's newest ready map and its content, or null when it has none. */
async function newestMap(projectId: number): Promise<{ id: number; map: CodeMapValue } | null> {
  const codeMap = await latestReadyCodeMap(projectId)
  if (!codeMap?.storageKey) return null
  return { id: codeMap.id, map: await readCodeMapFile(codeMap.storageKey) }
}

const SYMBOL_KINDS: ReadonlySet<CodeNodeKind> = new Set([
  'class',
  'function',
  'method',
  'variable',
  'validator',
  'guard',
])

/** What the element's patterns cover in `map`, the project's other links deciding the rest. */
function coverage(
  codeMapId: number,
  map: CodeMapValue,
  elementId: number,
  patterns: readonly string[],
  links: readonly CodeLink<number>[],
): ModelCodeCoverageOutput {
  const owners = codeOwners(map, links)
  const files: string[] = []
  const routes: { key: string; name: string }[] = []
  const counts = { files: 0, symbols: 0, routes: 0, tables: 0, externals: 0 }
  const keys = new Set<string>()
  for (const node of map.nodes) {
    keys.add(node.key)
    if (owners.get(node.key)?.owner !== elementId) continue
    if (node.kind === 'file') {
      counts.files += 1
      files.push(node.key)
    } else if (SYMBOL_KINDS.has(node.kind)) counts.symbols += 1
    else if (node.kind === 'route') {
      counts.routes += 1
      routes.push({ key: node.key, name: node.name })
    } else if (node.kind === 'table') counts.tables += 1
    else if (node.kind === 'external') counts.externals += 1
  }
  return {
    codeMapId,
    files: files.sort(compare).slice(0, MODEL_CODE_LINK_LIMITS.listed),
    routes: routes.sort((a, b) => compare(a.key, b.key)).slice(0, MODEL_CODE_LINK_LIMITS.listed),
    counts,
    missing: patterns.filter((pattern) => !keys.has(pattern)),
  }
}

/**
 * `GET …/elements/:elementId/code-links`: the element's patterns and what they cover in the
 * project's newest ready map; null when the element is not the project's.
 */
export async function elementCodeLinks(
  project: Project,
  elementId: number,
): Promise<ModelCodeLinksOutput | null> {
  const element = await projectElement(project.id, elementId)
  if (!element) return null
  const links = await projectCodeLinks(project.id)
  const patterns = links
    .filter((link) => link.owner === element.id)
    .map((link) => link.pattern)
    .sort(compare)
  const codeMap = await latestReadyCodeMap(project.id)
  if (!codeMap?.storageKey) return { elementId: element.id, patterns, coverage: null }
  if (patterns.length === 0) {
    const counts = { files: 0, symbols: 0, routes: 0, tables: 0, externals: 0 }
    return {
      elementId: element.id,
      patterns,
      coverage: { codeMapId: codeMap.id, files: [], routes: [], counts, missing: [] },
    }
  }
  const map = await readCodeMapFile(codeMap.storageKey)
  return {
    elementId: element.id,
    patterns,
    coverage: coverage(codeMap.id, map, element.id, patterns, links),
  }
}

/**
 * `GET /projects/:id/model/code-candidates?q=`: the newest ready map's applications and domains
 * whose key or name holds `query` (any case), sorted by key, bounded.
 */
export async function codeCandidates(
  project: Project,
  query: string | undefined,
): Promise<ModelCodeCandidatesOutput> {
  const newest = await newestMap(project.id)
  if (!newest) return { codeMapId: null, candidates: [], truncated: false }
  const needle = (query ?? '').toLowerCase()
  const heldBy = new Map(
    (await projectCodeLinks(project.id)).map((link) => [link.pattern, link.owner] as const),
  )
  const found = newest.map.nodes
    .filter(
      (node): node is typeof node & { kind: 'app' | 'domain' } =>
        (node.kind === 'app' || node.kind === 'domain') &&
        (node.key.toLowerCase().includes(needle) || node.name.toLowerCase().includes(needle)),
    )
    .sort((a, b) => compare(a.key, b.key))
  return {
    codeMapId: newest.id,
    candidates: found.slice(0, MODEL_CODE_LINK_LIMITS.candidates).map((node) => ({
      key: node.key,
      name: node.name,
      kind: node.kind,
      heldBy: heldBy.get(node.key) ?? null,
    })),
    truncated: found.length > MODEL_CODE_LINK_LIMITS.candidates,
  }
}

/** `GET /projects/:id/model/code-link-suggestions`: links proposed by name, never stored. */
export async function codeLinkSuggestions(
  project: Project,
): Promise<ModelCodeLinkSuggestionsOutput> {
  const newest = await newestMap(project.id)
  if (!newest) return { codeMapId: null, suggestions: [], truncated: false }
  const elements = await ModelElement.query()
    .where('projectId', project.id)
    .select('id', 'key', 'label', 'kind')
  const { suggestions, truncated } = suggestCodeLinks(
    newest.map,
    elements.map(({ id, key, label, kind }) => ({ owner: id, key, label, kind })),
    await projectCodeLinks(project.id),
    MODEL_CODE_LINK_LIMITS.suggestions,
  )
  return {
    codeMapId: newest.id,
    suggestions: suggestions.map(({ owner, elementKey, codeKey, kind, reason }) => ({
      elementId: owner,
      elementKey,
      codeKey,
      kind,
      reason,
    })),
    truncated,
  }
}

/** The graph kinds whose folder (`path`, the root when absent) says who covers them. */
const FOLDER_GRAPH_KINDS: ReadonlySet<GraphNode['kind']> = new Set([
  'application',
  'library',
  'domain',
  'module',
])

/**
 * The edge slices of the maps whose entities were opened last, by storage key (a stored map file
 * never changes: a new extraction is a new key), within `EDGE_SLICE_CACHE_LIMITS` (maps, and
 * edges in all; a slice above the edge budget alone is never kept). Concurrent opens of one map
 * read its file once; a failed read is not kept (`SizedPromiseCache`).
 */
const slices = new SizedPromiseCache<CodeMapValue>({
  maxEntries: EDGE_SLICE_CACHE_LIMITS.maps,
  maxSize: EDGE_SLICE_CACHE_LIMITS.edges,
  sizeOf: (slice) => slice.edges.length,
})

/** The part of a stored map `codeOwners` needs for an entity, read and cut once per map. */
function edgeSliceOf(storageKey: string): Promise<CodeMapValue> {
  return slices.get(storageKey, () => readCodeMapFile(storageKey).then(edgeCoverageSlice))
}

/**
 * The model element linked to an opened node of a map's code graph, for its badge: null unless
 * `architecture-agents`, `architecture-model` and `code-maps` are on for `owner` (the map's
 * owner), when the project has no link, or when no link covers the node. An application, a
 * library, a domain or a folder module is covered by its folder (`pathOwner`, as `codeOwners`
 * covers the map's node of that folder); an entity (a table) through the edges from covered code
 * (`codeOwners` of the map's edge slice, kept for the last `SLICES_KEPT` maps); the others
 * (workers, stores, services) never are.
 */
export async function graphNodeElement(
  codeMap: CodeMap & { storageKey: string },
  owner: User,
  node: GraphNode | null,
): Promise<{ id: number; key: string; label: string } | null> {
  if (!node || !(await codeLinksEnabled(owner))) return null
  const isFolder = FOLDER_GRAPH_KINDS.has(node.kind)
  if (!isFolder && node.kind !== 'entity') return null
  const links = await projectCodeLinks(codeMap.projectId)
  if (links.length === 0) return null
  const covered = isFolder
    ? pathOwner(links, node.path ?? '')
    : codeOwners(await edgeSliceOf(codeMap.storageKey), links).get(node.key)
  if (!covered) return null
  const element = await projectElement(codeMap.projectId, covered.owner)
  return element && { id: element.id, key: element.key, label: element.label }
}
