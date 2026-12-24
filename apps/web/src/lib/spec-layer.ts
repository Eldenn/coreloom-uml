// The specification layer of the code graph (behind `requirement-verdicts` and `code-graph`): where
// each requirement's confirmed code links sit on the graph as drawn, the state each node takes from
// the requirements that touch it (itself or what it holds), and what selecting one requirement
// shows. Pure functions, kept apart from the screen so they run in Node unit tests.
//
// A link names a code key of the newest ready map. It sits on the graph's node of that key when the
// graph draws it (a module, an entity, a process of an opened module), else on the deepest node
// whose folder holds the link's file: a function or a validator is not a node of the graph, the
// module whose folder holds it is. A link whose node is in no drawn folder is not placed.
import type { CodeGraphNode, CodeGraphTone } from '@/components/ui/code-graph'

/** A verdict's value, as `GET /projects/:id/requirement-verdicts` answers it. */
export type VerdictValue = 'met' | 'partial' | 'not_met' | 'undecidable'

/**
 * Where a requirement stands, worst first. `stale` (its code or the requirement changed since) sits below
 * `partial` and above `undecidable`: it no longer says anything about the code, so it never hides
 * a current failing verdict, but it outranks what cannot be told or was never judged since the
 * owner can act on it (judge it again). `unjudged`: confirmed links and no verdict, or a verdict
 * the owner dismissed. A `met` node is one where every requirement that touches it is met.
 */
export const REQUIREMENT_STATES = [
  'not_met',
  'partial',
  'stale',
  'undecidable',
  'unjudged',
  'met',
] as const
export type RequirementState = (typeof REQUIREMENT_STATES)[number]

/** A requirement with no confirmed, non-orphaned link, and a node no requirement touches. */
export type Coverage = RequirementState | 'uncovered'

const RANK: Readonly<Record<RequirementState, number>> = Object.fromEntries(
  REQUIREMENT_STATES.map((state, index) => [state, index]),
) as Record<RequirementState, number>

/** The worst of `states`; undefined when there is none. */
export function worstState(states: Iterable<RequirementState>): RequirementState | undefined {
  let worst: RequirementState | undefined
  for (const state of states) if (worst === undefined || RANK[state] < RANK[worst]) worst = state
  return worst
}

/** A link as the layer reads it (`GET /projects/:id/requirement-code-links`). */
export interface LayerLink {
  requirementId: number
  codeKey: string
  state: 'proposed' | 'confirmed' | 'dismissed'
  orphaned: boolean
  node: { path: string | null } | null
}

/** A verdict as the layer reads it. */
export interface LayerVerdict {
  requirementId: number
  verdict: VerdictValue
  stale: boolean
  resolution: 'open' | 'done' | 'dismissed'
}

/** Only a confirmed link whose node is in the newest map counts. */
export function countsForLayer(link: LayerLink): boolean {
  return link.state === 'confirmed' && !link.orphaned
}

/** Where one requirement stands, from its links and its current verdict. */
export function requirementCoverage(
  links: readonly LayerLink[],
  verdict: LayerVerdict | undefined,
): Coverage {
  if (!links.some(countsForLayer)) return 'uncovered'
  if (!verdict || verdict.resolution === 'dismissed') return 'unjudged'
  if (verdict.stale) return 'stale'
  return verdict.verdict
}

/** A node of the graph as drawn: its key, its group, and its folder when it stands for one. */
export interface LayerNode {
  key: string
  parent?: string | undefined
  /** A folder (`apps/api/app/projects/`) for an application, a library or a module. */
  folder?: string | undefined
}

/** The drawn graph, indexed once for every placement. */
export interface PlacementIndex {
  keys: ReadonlySet<string>
  /** The first node of each folder, by folder. */
  folders: ReadonlyMap<string, string>
  parentOf: ReadonlyMap<string, string>
}

export function placementIndex(nodes: readonly LayerNode[]): PlacementIndex {
  const keys = new Set<string>()
  const folders = new Map<string, string>()
  const parentOf = new Map<string, string>()
  for (const node of nodes) {
    if (keys.has(node.key)) continue
    keys.add(node.key)
    if (node.folder?.endsWith('/') && !folders.has(node.folder)) folders.set(node.folder, node.key)
  }
  for (const node of nodes)
    if (node.parent !== undefined && node.parent !== node.key && keys.has(node.parent))
      parentOf.set(node.key, node.parent)
  return { keys, folders, parentOf }
}

/** Where a link sits: on its own node (exact), on the folder holding its file, or nowhere. */
export interface Placement {
  key: string
  exact: boolean
}

export function placeLink(
  link: Pick<LayerLink, 'codeKey' | 'node'>,
  index: PlacementIndex,
): Placement | null {
  if (index.keys.has(link.codeKey)) return { key: link.codeKey, exact: true }
  const path = link.node?.path
  if (!path) return null
  // The deepest folder first: the file's own folder, then each one above it.
  for (let end = path.endsWith('/') ? path.length - 1 : path.lastIndexOf('/'); end > 0;) {
    const key = index.folders.get(path.slice(0, end + 1))
    if (key !== undefined) return { key, exact: false }
    end = path.lastIndexOf('/', end - 1)
  }
  return null
}

/** The keys of every group above `key`, nearest first (a cycle is cut). */
export function ancestorKeys(index: PlacementIndex, key: string): string[] {
  const out: string[] = []
  const seen = new Set([key])
  for (
    let p = index.parentOf.get(key);
    p !== undefined && !seen.has(p);
    p = index.parentOf.get(p)
  ) {
    out.push(p)
    seen.add(p)
  }
  return out
}

/** A requirement as the layer reads it: its id, where it stands, and its links. */
export interface LayerRequirement {
  id: number
  coverage: Coverage
  links: readonly LayerLink[]
}

/** What touches a node: the requirements linked to it, and those linked to what it holds. */
export interface NodeCoverage {
  /** The worst state of every requirement in `direct` and `inside`; `uncovered` for none. */
  state: Coverage
  /** Requirement ids whose links sit on the node, sorted. */
  direct: number[]
  /** Requirement ids whose links sit inside it only, sorted. */
  inside: number[]
}

export interface SpecLayer {
  /** Every drawn node, by key. */
  nodes: Map<string, NodeCoverage>
  /** The placements of each requirement's counted links, each key once. */
  placed: Map<number, Placement[]>
  /** How many counted links of each requirement could not be placed on the graph. */
  unplaced: Map<number, number>
}

const UNCOVERED: NodeCoverage = { state: 'uncovered', direct: [], inside: [] }

const byNumber = (a: number, b: number) => a - b
/** Ordinal order of keys, the same everywhere (unlike a locale's collation). */
function byKeyOf(a: Placement, b: Placement): number {
  if (a.key === b.key) return 0
  return a.key < b.key ? -1 : 1
}

/** One requirement's counted links, placed (each node once, exact first), and those left out. */
function placeRequirement(
  requirement: LayerRequirement,
  index: PlacementIndex,
): { placements: Placement[]; missed: number } {
  const mine = new Map<string, Placement>()
  let missed = 0
  for (const link of requirement.links.filter(countsForLayer)) {
    const placement = placeLink(link, index)
    if (!placement) missed += 1
    // An exact placement wins over the same node reached through its folder.
    else if (!mine.get(placement.key)?.exact) mine.set(placement.key, placement)
  }
  return { placements: [...mine.values()].sort(byKeyOf), missed }
}

/** What touches one node, from the requirements on it and inside it. */
function nodeCoverage(
  own: ReadonlySet<number> | undefined,
  held: ReadonlySet<number> | undefined,
  stateOf: ReadonlyMap<number, RequirementState>,
): NodeCoverage {
  if (!own && !held) return UNCOVERED
  const direct = own ? [...own].sort(byNumber) : []
  const inside = held ? [...held].filter((id) => !own?.has(id)).sort(byNumber) : []
  const state = worstState([...direct, ...inside].map((id) => stateOf.get(id) ?? 'unjudged'))
  return { state: state ?? 'uncovered', direct, inside }
}

function addTo(map: Map<string, Set<number>>, key: string, id: number) {
  const set = map.get(key)
  if (set) set.add(id)
  else map.set(key, new Set([id]))
}

/**
 * The layer for the graph as drawn: each requirement's counted links placed, then each node's
 * state, the worst of the requirements linked to it or to anything it holds (a closed group shows
 * the worst of what it holds). A node no requirement touches is `uncovered`.
 */
export function specLayer(
  nodes: readonly LayerNode[],
  requirements: readonly LayerRequirement[],
): SpecLayer {
  const index = placementIndex(nodes)
  const direct = new Map<string, Set<number>>()
  const inside = new Map<string, Set<number>>()
  const stateOf = new Map<number, RequirementState>()
  const placed = new Map<number, Placement[]>()
  const unplaced = new Map<number, number>()

  for (const requirement of requirements) {
    if (requirement.coverage === 'uncovered') continue
    stateOf.set(requirement.id, requirement.coverage)
    const { placements, missed } = placeRequirement(requirement, index)
    for (const { key } of placements) {
      addTo(direct, key, requirement.id)
      for (const above of ancestorKeys(index, key)) addTo(inside, above, requirement.id)
    }
    placed.set(requirement.id, placements)
    if (missed > 0) unplaced.set(requirement.id, missed)
  }

  const out = new Map<string, NodeCoverage>()
  for (const key of index.keys)
    out.set(key, nodeCoverage(direct.get(key), inside.get(key), stateOf))
  return { nodes: out, placed, unplaced }
}

/** What selecting one requirement shows on the graph. */
export interface RequirementFocus {
  /** The nodes its links sit on. */
  targets: string[]
  /** The groups above them, to draw open. */
  holders: string[]
  /** Groups a link sits on through its folder only: opening them may draw the exact node. */
  toOpen: string[]
  /** The two ends of the path lit between them, only when there are exactly two. */
  path: readonly [string, string] | null
}

const NO_FOCUS: RequirementFocus = { targets: [], holders: [], toOpen: [], path: null }

export function requirementFocus(
  nodes: readonly LayerNode[],
  layer: SpecLayer,
  requirementId: number,
): RequirementFocus {
  const placements = layer.placed.get(requirementId)
  if (!placements?.length) return NO_FOCUS
  const index = placementIndex(nodes)
  const targets = placements.map((placement) => placement.key)
  const targetSet = new Set(targets)
  const holders = new Set<string>()
  for (const key of targets)
    for (const above of ancestorKeys(index, key)) if (!targetSet.has(above)) holders.add(above)
  const [first = '', second = ''] = targets
  return {
    targets,
    holders: [...holders].sort(),
    toOpen: placements.filter((placement) => !placement.exact).map((placement) => placement.key),
    path: targets.length === 2 ? [first, second] : null,
  }
}

/** The status keys of the layer, as CodeGraph's `statuses` and each node's `status` name them. */
export const FOCUS_IN = 'focus:in'
export const FOCUS_HOLDS = 'focus:holds'
export const coverageStatus = (coverage: Coverage) => `spec:${coverage}`

/**
 * Each node's status key: its coverage on the whole graph; while a requirement is selected, the
 * nodes its links sit on and the groups that hold them (the others have none).
 */
export function nodeStatus(
  key: string,
  layer: SpecLayer,
  focus: { targets: ReadonlySet<string>; holders: ReadonlySet<string> } | null,
): string | undefined {
  if (focus) {
    if (focus.targets.has(key)) return FOCUS_IN
    return focus.holders.has(key) ? FOCUS_HOLDS : undefined
  }
  return coverageStatus(layer.nodes.get(key)?.state ?? 'uncovered')
}

/** The tone each state takes in the status layer; text always says the state as well. */
export const COVERAGE_TONE: Readonly<Record<Coverage, CodeGraphTone>> = {
  not_met: 'danger',
  partial: 'warning',
  stale: 'warning',
  undecidable: 'info',
  unjudged: 'info',
  met: 'success',
  uncovered: 'neutral',
}

/**
 * The nodes as CodeGraph draws them with the layer: on the whole graph, each node's status is its
 * state (its text is the worst verdict, drawn on the node and said in the list view); while a
 * requirement is selected, the status says which nodes are in it or hold it, and a badge keeps
 * the worst verdict of each node any requirement touches.
 */
export function decorateNodes(
  nodes: readonly CodeGraphNode[],
  layer: SpecLayer,
  focus: { targets: ReadonlySet<string>; holders: ReadonlySet<string> } | null,
  badgeOf: (state: RequirementState) => string,
): CodeGraphNode[] {
  return nodes.map((node) => {
    const status = nodeStatus(node.key, layer, focus)
    const state = layer.nodes.get(node.key)?.state ?? 'uncovered'
    const badge = focus && state !== 'uncovered' ? badgeOf(state) : undefined
    const { status: _status, badge: _badge, ...rest } = node
    return {
      ...rest,
      ...(status === undefined ? {} : { status }),
      ...(badge === undefined ? {} : { badge }),
    }
  })
}

/** The code graph's node kinds a requirement may be linked to (`linkableNodes` of the API). */
const LINKABLE_KINDS: ReadonlySet<string> = new Set([
  'domain',
  'module',
  'entity',
  'route',
  'job',
  'command',
  'handler',
])

/** Whether a drawn node can be linked by hand: never an application, a store, a service… */
export function isLinkableKind(kind: string): boolean {
  return LINKABLE_KINDS.has(kind)
}

/**
 * Why evidence cannot open in the code panel, which reads the shown map's commit only: the
 * verdict was read at another commit (`other_commit`), or the map holds none (`no_commit`).
 */
export function evidenceInPanel(
  verdictCommit: string,
  mapCommit: string | null,
): 'panel' | 'other_commit' | 'no_commit' {
  if (mapCommit === null) return 'no_commit'
  return verdictCommit.toLowerCase() === mapCommit.toLowerCase() ? 'panel' : 'other_commit'
}
