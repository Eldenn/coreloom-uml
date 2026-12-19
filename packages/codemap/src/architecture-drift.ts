import { type DomainDependencyEvidence, domainDependencyEvidence } from './code-graph-levels.ts'
import { type CodeLink, codeOwners, ownerFinder } from './code-links.ts'
import { type CodeMap, type CodeNode, compare, within } from './code-map.ts'

/*
 * The architecture drift: what changed in the code between two maps of the same repository and
 * branch, said as operations on the project's architecture model. A pure function, with no model
 * call and no source code (a map holds none): same input, same operations, in the same order.
 *
 * This package does not import `@coreloom-uml/uml` at run time: the model comes in a minimal shape
 * of its own (`DriftModel`), the implied relations computed by the caller (`impliedRelations` of
 * `packages/uml`), and the operations go out in types of their own (`DriftOperation`), which the
 * API turns into `ModelChange`s. The few rules of the model the drift must respect (the key shape,
 * the reserved keys, the bounds of a label and of an evidence) are copied in `DRIFT_MODEL_RULES`,
 * and a test checks them against `packages/uml`.
 *
 * Four kinds, each on what changed since `previous`:
 * 1. a `domain` new in `next`, covered by no pattern but the `app:` pattern of its application,
 *    held by a container: a component is created under that container and linked to the domain;
 *    when an element linked to no code already has the domain's name (its key or its label,
 *    compared without case or separators), that element is linked instead (O4);
 * 2. a dependency between two domains new in `next` (`domainDependencyEvidence`, the one
 *    definition), the first covered by X and the second by Y, with no relation X → Y of any label
 *    and none implied: a relation X → Y "Uses", citing the importing node;
 * 3. a relation X → Y of the model that stood for dependencies of `previous` none of which is left
 *    in `next`: removed;
 * 4. an element whose patterns covered code in `previous` and cover nothing in `next`: deprecated.
 * Outside packages (`module:`) and outside services (`external`) are left out.
 *
 * A map is a stranger's input: the work is linear in its size (no pass per new domain over the
 * map, key suffixes counted per base), and the new domains read stop at what one batch can hold
 * (`DRIFT_MODEL_RULES.changesPerBatch`, the first ones by key). No clock is read: the result
 * depends on the input alone, and a map's size is bounded by `CODE_MAP_LIMITS` at its upload.
 */

/** The rules of `packages/uml` the operations must respect, copied (checked by a test). */
export const DRIFT_MODEL_RULES = {
  /** `MODEL_KEY_PATTERN`. */
  keyPattern: /^[A-Za-z_][A-Za-z0-9_]*$/,
  /** `MODEL_LIMITS.keyLength`. */
  keyLength: 64,
  /** `MODEL_LIMITS.labelLength`. */
  labelLength: 200,
  /** `MODEL_RESERVED_KEYS`, refused whatever their case. */
  reservedKeys: [
    'caption',
    'endlegend',
    'footer',
    'header',
    'hide',
    'legend',
    'newpage',
    'scale',
    'show',
    'skinparam',
    'title',
  ],
  /** `MODEL_CHANGE_LIMITS.evidence`. */
  evidencePerOperation: 10,
  /** `MODEL_CHANGE_LIMITS.evidencePath`. */
  evidencePath: 300,
  /** `MODEL_CHANGE_LIMITS.codeKey`. */
  codeKey: 1300,
  /** `MODEL_CHANGE_LIMITS.changesPerBatch`: the new domains read at most. */
  changesPerBatch: 50,
} as const

/** The label of a relation the drift proposes. */
export const DRIFT_RELATION_LABEL = 'Uses'

/** An element of the model, as the drift reads it. */
export type DriftElement = {
  key: string
  kind: string
  label: string
  parentKey?: string | null
  status: string
}

/** A relation of the model: its ends by key, and its label (`''` when it has none). */
export type DriftRelation = { fromKey: string; toKey: string; label: string }

export type DriftModel = {
  elements: readonly DriftElement[]
  relations: readonly DriftRelation[]
  /** The pairs the stored relations imply (`impliedRelations` of `packages/uml`). */
  implied: readonly { fromKey: string; toKey: string }[]
}

/** A code link of the model: the pattern an element holds, the element by its key. */
export type DriftLink = { elementKey: string; pattern: string }

/** Where the map shows a change: a path of the repository, its line, the node's key. */
export type DriftEvidence = { path: string; line?: number; codeKey?: string }

/**
 * The domain an operation of a new domain comes from, as the map says it (raw, untransformed):
 * the API screens it before anything derived from it (a key, a label) is stored, since a derived
 * value no longer looks like what it was made from.
 */
export type DriftSource = { domainKey: string; path: string; name: string }

export type DriftOperation =
  | {
      op: 'create_element'
      key: string
      kind: 'component'
      parentKey: string
      label: string
      evidence: DriftEvidence[]
      source: DriftSource
    }
  | {
      op: 'link_code'
      key: string
      codeKeyPattern: string
      match: 'exact'
      /** `created`: the element the same drift creates; `name`: an element of that name (O4). */
      reason: 'created' | 'name'
      evidence: DriftEvidence[]
      source: DriftSource
    }
  | {
      op: 'create_relation'
      fromKey: string
      toKey: string
      label: typeof DRIFT_RELATION_LABEL
      evidence: DriftEvidence[]
    }
  | {
      op: 'remove_relation'
      fromKey: string
      toKey: string
      label: string
      evidence: DriftEvidence[]
    }
  | { op: 'deprecate_element'; key: string; evidence: DriftEvidence[] }

export type ArchitectureDriftInput = {
  previous: CodeMap
  next: CodeMap
  model: DriftModel
  links: readonly DriftLink[]
  /**
   * Keys of new domains not to read (the caller's: domains whose link the owner refused). Left
   * out before the batch's window, so they never take the place of others.
   */
  skipDomains?: ReadonlySet<string>
}

const DEPRECATED = 'deprecated'
/** The element kinds a domain may be linked to by its name. */
const NAMED_KINDS: ReadonlySet<string> = new Set(['container', 'component'])
const RESERVED: ReadonlySet<string> = new Set(DRIFT_MODEL_RULES.reservedKeys)

/** A name compared without case or separators: `user-accounts`, `user_accounts`, "User Accounts". */
function normalizedName(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
}

const lastSegment = (folder: string) => folder.slice(folder.lastIndexOf('/') + 1)

/**
 * The base of a key made from a folder's name: accents dropped, every other character but a
 * letter, a digit or `_` turned into `_` (`user-accounts` → `user_accounts`), `_` before a leading
 * digit, cut to `DRIFT_MODEL_RULES.keyLength`; a reserved word gets `_module`.
 */
function keyBase(name: string): string {
  let base = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
  if (base === '') base = 'module'
  if (/^[0-9]/.test(base)) base = `_${base}`
  base = base.slice(0, DRIFT_MODEL_RULES.keyLength)
  if (RESERVED.has(base.toLowerCase())) base = `${base}_module`
  return base
}

/**
 * Keys of the model made from folder names, none of them taken (`taken`, compared without case,
 * as the model refuses two keys that differ only by case), nor given twice: the base of a name
 * (`keyBase`), then `_2`, `_3`… The next suffix of each base is remembered, so N names of one base
 * cost O(N) in all, never O(N²): a hostile map may hold thousands of folders of one name.
 */
export function driftKeyAllocator(taken: Iterable<string>): (name: string) => string {
  const used = new Set<string>()
  for (const key of taken) used.add(key.toLowerCase())
  const nextSuffix = new Map<string, number>()
  return (name: string) => {
    const base = keyBase(name)
    const id = base.toLowerCase()
    let key = base
    if (used.has(key.toLowerCase())) {
      let n = nextSuffix.get(id) ?? 2
      do {
        const suffix = `_${n}`
        key = `${base.slice(0, DRIFT_MODEL_RULES.keyLength - suffix.length)}${suffix}`
        n += 1
      } while (used.has(key.toLowerCase()))
      nextSuffix.set(id, n)
    }
    used.add(key.toLowerCase())
    return key
  }
}

/** One key made from a folder's name, none of `taken` (lower-cased keys): `driftKeyAllocator`. */
export function driftModelKey(name: string, taken: ReadonlySet<string>): string {
  return driftKeyAllocator(taken)(name)
}

/** A label made from a folder's name: `user-accounts` → "User accounts". */
export function driftLabel(name: string): string {
  const words = name
    .replace(/[-_.\s]+/g, ' ')
    .trim()
    .slice(0, DRIFT_MODEL_RULES.labelLength)
  const label = words === '' ? name.slice(0, DRIFT_MODEL_RULES.labelLength) : words
  return label.charAt(0).toUpperCase() + label.slice(1)
}

/** Evidence the proposal schema takes: a path not too long, a code key not too long. */
function evidenceOf(path: string | undefined, line?: number, codeKey?: string): DriftEvidence[] {
  if (path === undefined || path === '' || path.length > DRIFT_MODEL_RULES.evidencePath) return []
  return [
    {
      path,
      ...(line !== undefined && line > 0 ? { line } : {}),
      ...(codeKey !== undefined && codeKey.length <= DRIFT_MODEL_RULES.codeKey ? { codeKey } : {}),
    },
  ]
}

function compareEvidence(a: DriftEvidence, b: DriftEvidence): number {
  return (
    compare(a.path, b.path) ||
    (a.line ?? 0) - (b.line ?? 0) ||
    compare(a.codeKey ?? '', b.codeKey ?? '')
  )
}

/** Evidence sorted, each once, at most `max` (`DRIFT_MODEL_RULES.evidencePerOperation`). */
function boundedEvidence(
  items: readonly DriftEvidence[],
  max: number = DRIFT_MODEL_RULES.evidencePerOperation,
): DriftEvidence[] {
  const seen = new Set<string>()
  const out: DriftEvidence[] = []
  for (const item of [...items].sort(compareEvidence)) {
    const id = JSON.stringify([item.path, item.line ?? null, item.codeKey ?? null])
    if (seen.has(id)) continue
    seen.add(id)
    out.push(item)
  }
  return out.slice(0, max)
}

/**
 * The `max` smallest evidence of what is added, kept as it comes: trimmed whenever it holds four
 * times `max`, so a pair of elements that a hostile map backs by hundreds of thousands of
 * dependencies costs O(n log max), never a copy per dependency.
 */
function evidenceKeeper(max: number) {
  let items: DriftEvidence[] = []
  return {
    add(evidence: readonly DriftEvidence[]) {
      for (const item of evidence) items.push(item)
      if (items.length >= max * 4) items = boundedEvidence(items, max)
    },
    list: () => boundedEvidence(items, max),
  }
}

const pairId = (from: string, to: string) => JSON.stringify([from, to])

/** The elements of the model by key, and whether one is the ancestor of the other. */
function elementIndex(model: DriftModel) {
  const byKey = new Map<string, DriftElement>()
  for (const element of model.elements) if (!byKey.has(element.key)) byKey.set(element.key, element)
  const ancestors = (key: string): Set<string> => {
    const out = new Set<string>()
    let parent = byKey.get(key)?.parentKey ?? undefined
    while (parent && !out.has(parent)) {
      out.add(parent)
      parent = byKey.get(parent)?.parentKey ?? undefined
    }
    return out
  }
  return { byKey, ancestors }
}

/** The domains of a map that have a folder, by key. */
function domainsOf(map: CodeMap): Map<string, CodeNode & { path: string }> {
  const out = new Map<string, CodeNode & { path: string }>()
  for (const node of map.nodes) {
    if (node.kind === 'domain' && node.path !== undefined)
      out.set(node.key, node as CodeNode & { path: string })
  }
  return out
}

/**
 * The application of a domain: the deepest `app` node whose folder holds it. The `app` nodes are
 * read once, deepest first (a map holds a few; its domains may be thousands).
 */
function applicationFinder(map: CodeMap): (domainPath: string) => CodeNode | undefined {
  const apps = map.nodes
    .filter((node) => node.kind === 'app')
    .map((node) => ({
      node,
      folder: node.path === undefined || node.path === '.' ? '' : node.path,
    }))
    .sort((a, b) => b.folder.length - a.folder.length || compare(a.node.key, b.node.key))
  return (domainPath) =>
    apps.find(({ folder }) => folder !== domainPath && within(domainPath, folder))?.node
}

/** The dependencies between two domains (`domain:` keys at both ends). */
function domainPairs(map: CodeMap): DomainDependencyEvidence[] {
  return domainDependencyEvidence(map).filter(
    (dependency) => dependency.from.startsWith('domain:') && dependency.to.startsWith('domain:'),
  )
}

/** The elements that own at least one node of the map through their patterns. */
function coveringElements(map: CodeMap, links: readonly CodeLink<string>[]): Set<string> {
  const out = new Set<string>()
  for (const ownership of codeOwners(map, links).values()) out.add(ownership.owner)
  return out
}

/** What the drift found: its operations, and how many it left out of one batch. */
export type ArchitectureDrift = {
  operations: DriftOperation[]
  /** Operations of new domains left out past `DRIFT_MODEL_RULES.changesPerBatch`. */
  truncated: number
}

/**
 * The unlinked elements a new domain may be linked to by its name (O4): a container or a
 * component, not deprecated, holding no code pattern, under the domain's container or with no
 * parent at all (S3: a same-named element of another container is another thing). Found by the
 * name compared without case or separators (key, then label), or by the key the name would make
 * (`keyBase`, compared without case: `équipe` finds `equipe`, `title` finds `title_module`).
 * Indexed once: a hostile map's thousands of new domains each cost a lookup.
 */
function nameMatcher(
  model: DriftModel,
  linked: ReadonlySet<string>,
  ancestors: (key: string) => Set<string>,
) {
  const byName = new Map<string, DriftElement[]>()
  const add = (id: string, element: DriftElement) => {
    const list = byName.get(id)
    if (list) list.push(element)
    else byName.set(id, [element])
  }
  for (const element of model.elements) {
    if (!NAMED_KINDS.has(element.kind) || element.status === DEPRECATED) continue
    if (linked.has(element.key)) continue
    add(`name:${normalizedName(element.key)}`, element)
    add(`key:${element.key.toLowerCase()}`, element)
    add(`label:${normalizedName(element.label)}`, element)
  }
  for (const list of byName.values()) list.sort((a, b) => compare(a.key, b.key))
  return (name: string, containerKey: string, claimed: ReadonlySet<string>) => {
    const wanted = normalizedName(name)
    if (wanted === '') return undefined
    for (const id of [`name:${wanted}`, `key:${keyBase(name).toLowerCase()}`, `label:${wanted}`]) {
      const found = byName
        .get(id)
        ?.find(
          (element) =>
            !claimed.has(element.key) &&
            (!element.parentKey || ancestors(element.key).has(containerKey)),
        )
      if (found) return found
    }
    return undefined
  }
}

/**
 * The operations that bring the model in line with what changed in the code between `previous`
 * and `next` (see the header of this file), sorted: the creations and links of new domains by
 * domain key (each creation right before its link), then the new relations by their ends, the
 * removed relations by their ends and label, the deprecations by key. Linear in the maps' size:
 * the links are indexed once (`ownerFinder`), each pair of elements keeps only the evidence its
 * operation shows.
 */
export function computeArchitectureDrift(input: ArchitectureDriftInput): ArchitectureDrift {
  const { previous, next, model } = input
  const links: CodeLink<string>[] = input.links.map((link) => ({
    owner: link.elementKey,
    pattern: link.pattern,
  }))
  const { byKey, ancestors } = elementIndex(model)
  const linked = new Set(links.map((link) => link.owner))
  const ownerOf = ownerFinder(links)
  const isLive = (key: string) => {
    const element = byKey.get(key)
    return element !== undefined && element.status !== DEPRECATED
  }

  // 1. New domains, at most what one batch can hold, the first by key: a domain that does not
  // fit is counted in `truncated`, and a smaller one after it may still fit.
  const previousKeys = new Set(previous.nodes.map((node) => node.key))
  const nextDomains = domainsOf(next)
  const applicationOf = applicationFinder(next)
  const allocateKey = driftKeyAllocator(model.elements.map((element) => element.key))
  const matchByName = nameMatcher(model, linked, ancestors)
  const claimed = new Set<string>()
  const domainOps: DriftOperation[] = []
  /** The links the new domains get, for the coverage of new dependencies. */
  const added: CodeLink<string>[] = []
  const created = new Set<string>()
  let truncated = 0
  const newDomains = [...nextDomains.values()]
    .filter((domain) => !previousKeys.has(domain.key))
    .sort((a, b) => compare(a.key, b.key))
  const limit = DRIFT_MODEL_RULES.changesPerBatch
  for (const domain of newDomains) {
    if (input.skipDomains?.has(domain.key)) continue
    const app = applicationOf(domain.path)
    if (!app) continue
    const owner = ownerOf(domain.path)
    if (!owner || owner.pattern !== app.key) continue
    const container = byKey.get(owner.owner)
    if (container?.kind !== 'container' || container.status === DEPRECATED) continue
    const name = lastSegment(domain.path)
    const byName = matchByName(name, container.key, claimed)
    const size = byName ? 1 : 2
    if (domainOps.length + size > limit) {
      truncated += size
      continue
    }
    const source = { domainKey: domain.key, path: domain.path, name }
    const evidence = evidenceOf(domain.path, undefined, domain.key)
    if (byName) {
      claimed.add(byName.key)
      added.push({ owner: byName.key, pattern: domain.key })
      domainOps.push({
        op: 'link_code',
        key: byName.key,
        codeKeyPattern: domain.key,
        match: 'exact',
        reason: 'name',
        evidence,
        source,
      })
      continue
    }
    const key = allocateKey(name)
    created.add(key)
    added.push({ owner: key, pattern: domain.key })
    domainOps.push(
      {
        op: 'create_element',
        key,
        kind: 'component',
        parentKey: container.key,
        label: driftLabel(name),
        evidence,
        source,
      },
      {
        op: 'link_code',
        key,
        codeKeyPattern: domain.key,
        match: 'exact',
        reason: 'created',
        evidence,
        source,
      },
    )
  }

  // 4 first: what loses its code is never given a new relation.
  const before = coveringElements(previous, links)
  const after = coveringElements(next, links)
  const deprecated = [...before].filter((key) => !after.has(key) && isLive(key)).sort(compare)
  const deprecating = new Set(deprecated)

  // 2. New dependencies. Each pair of elements is judged once; its evidence puts the importing
  // files first, then the imported ones (the drafts read both), half the evidence each at most.
  const previousPairs = domainPairs(previous)
  const nextPairs = domainPairs(next)
  const previousIds = new Set(previousPairs.map((d) => pairId(d.from, d.to)))
  const drawn = new Set([
    ...model.relations.map((r) => pairId(r.fromKey, r.toKey)),
    ...model.implied.map((r) => pairId(r.fromKey, r.toKey)),
  ])
  const ownerWithAdded = ownerFinder([...links, ...added])
  const usable = (key: string) => (created.has(key) || isLive(key)) && !deprecating.has(key)
  const half = DRIFT_MODEL_RULES.evidencePerOperation / 2
  type NewRelation = {
    fromKey: string
    toKey: string
    importers: ReturnType<typeof evidenceKeeper>
    imported: ReturnType<typeof evidenceKeeper>
  }
  const relations = new Map<string, NewRelation>()
  const refused = new Set<string>()
  for (const dependency of nextPairs) {
    if (previousIds.has(pairId(dependency.from, dependency.to))) continue
    const fromDomain = nextDomains.get(dependency.from)
    const toDomain = nextDomains.get(dependency.to)
    if (!fromDomain || !toDomain) continue
    const fromKey = ownerWithAdded(fromDomain.path)?.owner
    const toKey = ownerWithAdded(toDomain.path)?.owner
    if (fromKey === undefined || toKey === undefined || fromKey === toKey) continue
    const id = pairId(fromKey, toKey)
    let relation = relations.get(id)
    if (!relation) {
      if (refused.has(id)) continue
      if (
        !usable(fromKey) ||
        !usable(toKey) ||
        drawn.has(id) ||
        ancestors(fromKey).has(toKey) ||
        ancestors(toKey).has(fromKey)
      ) {
        refused.add(id)
        continue
      }
      relation = { fromKey, toKey, importers: evidenceKeeper(half), imported: evidenceKeeper(half) }
      relations.set(id, relation)
    }
    const { from, to } = dependency.evidence
    relation.importers.add(evidenceOf(from.path, from.line, from.key))
    relation.imported.add(evidenceOf(to.path, to.line, to.key))
  }
  const relationOps: DriftOperation[] = [...relations.values()]
    .sort((a, b) => compare(a.fromKey, b.fromKey) || compare(a.toKey, b.toKey))
    .map(({ fromKey, toKey, importers, imported }) => {
      const first = importers.list()
      const shown = new Set(first.map((item) => JSON.stringify(item)))
      const then = imported.list().filter((item) => !shown.has(JSON.stringify(item)))
      return {
        op: 'create_relation',
        fromKey,
        toKey,
        label: DRIFT_RELATION_LABEL,
        evidence: [...first, ...then].slice(0, DRIFT_MODEL_RULES.evidencePerOperation),
      }
    })

  // 3. Relations whose code dependencies are gone.
  const backedBy = (map: CodeMap, pairs: readonly DomainDependencyEvidence[]) => {
    const domains = domainsOf(map)
    const out = new Map<string, ReturnType<typeof evidenceKeeper>>()
    for (const dependency of pairs) {
      const fromPath = domains.get(dependency.from)?.path
      const toPath = domains.get(dependency.to)?.path
      if (fromPath === undefined || toPath === undefined) continue
      const fromKey = ownerOf(fromPath)?.owner
      const toKey = ownerOf(toPath)?.owner
      if (fromKey === undefined || toKey === undefined || fromKey === toKey) continue
      const id = pairId(fromKey, toKey)
      let kept = out.get(id)
      if (!kept) {
        kept = evidenceKeeper(DRIFT_MODEL_RULES.evidencePerOperation)
        out.set(id, kept)
      }
      const { from } = dependency.evidence
      kept.add(evidenceOf(from.path, from.line, from.key))
    }
    return out
  }
  const backedBefore = backedBy(previous, previousPairs)
  const backedAfter = backedBy(next, nextPairs)
  const removeOps: DriftOperation[] = model.relations
    .filter((relation) => {
      const id = pairId(relation.fromKey, relation.toKey)
      return backedBefore.has(id) && !backedAfter.has(id)
    })
    .sort(
      (a, b) =>
        compare(a.fromKey, b.fromKey) || compare(a.toKey, b.toKey) || compare(a.label, b.label),
    )
    .map((relation) => ({
      op: 'remove_relation',
      fromKey: relation.fromKey,
      toKey: relation.toKey,
      label: relation.label,
      evidence: backedBefore.get(pairId(relation.fromKey, relation.toKey))?.list() ?? [],
    }))

  const linksOf = new Map<string, CodeLink<string>[]>()
  for (const link of links) {
    const owned = linksOf.get(link.owner)
    if (owned) owned.push(link)
    else linksOf.set(link.owner, [link])
  }
  const deprecateOps: DriftOperation[] = deprecated.map((key) => ({
    op: 'deprecate_element',
    key,
    evidence: boundedEvidence(
      (linksOf.get(key) ?? []).flatMap((link) => {
        const folder = link.pattern.replace(/^(app|domain):/, '')
        return evidenceOf(folder === '.' ? undefined : folder, undefined, link.pattern)
      }),
    ),
  }))

  return { operations: [...domainOps, ...relationOps, ...removeOps, ...deprecateOps], truncated }
}
