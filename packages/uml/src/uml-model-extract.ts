// What saving a C4 view or a sequence diagram writes into the architecture model. A shared
// attribute is written only when it changed in this view, compared with the view as the editor
// loaded it (the base), never with the model: a tab opened before another view renamed an element
// must not revert the rename. The keys the model changed after that load (`staleKeys`) write
// nothing. Removing a box from a view deletes nothing.
import type { C4Diagram, SequenceDiagram, UmlSpec } from './uml.ts'
import {
  type ArchitectureModel,
  describeRelation,
  isModelKey,
  MODEL_ELEMENT_KINDS,
  MODEL_KEY_PATTERN,
  type ModelElement,
  type ModelProblem,
  type ModelRelation,
  type ModelRelationRef,
  relationId,
} from './uml-model.ts'
import { checkModel } from './uml-model-check.ts'
import {
  boundaryParents,
  type C4Node,
  c4Nodes,
  enclosingModelBoundary,
  modelIndex,
  SHARED_ATTRIBUTES,
  type SharedAttribute,
  sharedValue,
} from './uml-model-views.ts'

/** New values of an element; `null` clears an optional one. */
interface ModelElementChanges {
  label?: string
  description?: string | null
  technology?: string | null
  external?: boolean
  shape?: ModelElement['shape'] | null
  parentKey?: string | null
}

/** New values of a relation; `null` clears one. */
interface ModelRelationChanges {
  technology?: string | null
  interaction?: ModelRelation['interaction'] | null
}

interface ModelExtraction {
  createElements: ModelElement[]
  updateElements: { key: string; changes: ModelElementChanges }[]
  createRelations: ModelRelation[]
  updateRelations: (ModelRelationRef & { changes: ModelRelationChanges })[]
  problems: ModelProblem[]
}

interface ModelExtractionOptions {
  /**
   * The keys of the elements that changed in the model after the editor loaded the base: their
   * newer value wins, so the view writes none of their shared attributes nor their parent.
   */
  staleKeys?: ReadonlySet<string>
}

const NO_KEYS: ReadonlySet<string> = new Set()

const emptyExtraction = (): ModelExtraction => ({
  createElements: [],
  updateElements: [],
  createRelations: [],
  updateRelations: [],
  problems: [],
})

// ── C4 ──────────────────────────────────────────────────────────────────────────────────────────

/** How a box of the view stands with the model: linked, created by this save, or neither. */
type NodeStatus = 'linked' | 'created' | 'unlinked'

function nodeStatus(
  node: C4Node,
  byKey: ReadonlyMap<string, ModelElement>,
  problems: ModelProblem[] | null,
): NodeStatus {
  if (!isModelKey(node.id)) {
    problems?.push({
      code: 'invalid_key',
      severity: 'warning',
      message: `${node.id} is not a valid model key (${MODEL_KEY_PATTERN}, not a reserved word): it stays out of the model.`,
      key: node.id,
    })
    return 'unlinked'
  }
  const element = byKey.get(node.id)
  if (!element) return 'created'
  if (element.kind === node.kind) return 'linked'
  // A warning, like `invalid_key`: the save of an existing view is never blocked by it.
  problems?.push({
    code: 'kind_mismatch',
    severity: 'warning',
    message: `${node.id} is a ${element.kind} in the model but the view draws it as a ${node.kind}: it stays out of the model.`,
    key: node.id,
  })
  return 'unlinked'
}

interface C4Reading {
  nodes: Map<string, C4Node>
  status: Map<string, NodeStatus>
  parents: Map<string, string | undefined>
}

function readC4(
  view: C4Diagram,
  byKey: ReadonlyMap<string, ModelElement>,
  problems: ModelProblem[] | null,
): C4Reading {
  const nodes = c4Nodes(view)
  const status = new Map<string, NodeStatus>()
  for (const node of nodes.values()) status.set(node.id, nodeStatus(node, byKey, problems))
  return { nodes, status, parents: boundaryParents(view) }
}

/**
 * The parent the view gives a box: the first boundary around it, through plain sub-boundaries,
 * that is a model element (linked or created by this save), when its kind is allowed.
 */
function drawnParent(node: C4Node, reading: C4Reading): string | undefined {
  const isModel = (id: string) => {
    const status = reading.status.get(id)
    return (
      reading.nodes.get(id)?.source === 'boundary' && (status === 'linked' || status === 'created')
    )
  }
  const id = enclosingModelBoundary(node.drawnIn, reading.parents, isModel)
  const parent = id === undefined ? undefined : reading.nodes.get(id)
  if (!parent) return undefined
  const allowed: readonly string[] = MODEL_ELEMENT_KINDS[node.kind].parentKinds
  return allowed.includes(parent.kind) ? parent.id : undefined
}

/**
 * A new element from a box. Its label is taken as drawn: one over `MODEL_LIMITS.labelLength` is
 * an `invalid_value` error from `checkModel`, which blocks the save (shown as a 422), since the
 * view schema itself has no bound.
 */
function createdElement(node: C4Node, parentKey: string | undefined): ModelElement {
  const a = node.attributes
  return {
    key: node.id,
    kind: node.kind,
    ...(parentKey !== undefined ? { parentKey } : {}),
    label: a.label || node.id,
    ...(a.description ? { description: a.description } : {}),
    ...(a.technology ? { technology: a.technology } : {}),
    ...(a.external ? { external: true } : {}),
    ...(a.shape ? { shape: a.shape } : {}),
    status: 'current',
    tags: [],
    links: [],
  }
}

/** The change of one attribute as the model stores it: an empty text or a default clears. */
function changeValue(attribute: SharedAttribute, node: C4Node): string | boolean | null {
  if (attribute === 'shape') return node.attributes.shape ?? null
  return sharedValue(attribute, node.attributes) ?? null
}

/** What changed in this view for a linked box, keeping only what differs from the model. */
function elementChanges(
  node: C4Node,
  before: C4Node,
  parentNow: string | undefined,
  parentBefore: string | undefined,
  element: ModelElement,
): ModelElementChanges {
  const changes: Record<string, string | boolean | null> = {}
  const attributes = node.source === 'element' ? SHARED_ATTRIBUTES : (['label'] as const)
  for (const attribute of attributes) {
    const now = sharedValue(attribute, node.attributes)
    if (now === sharedValue(attribute, before.attributes)) continue
    if (now === sharedValue(attribute, element)) continue
    // A label is never cleared: an empty one in a view leaves the model's.
    if (attribute === 'label' && now === undefined) continue
    changes[attribute] = changeValue(attribute, node)
  }
  if (parentNow !== parentBefore && parentNow !== element.parentKey)
    changes.parentKey = parentNow ?? null
  return changes as ModelElementChanges
}

function differsFromModel(
  node: C4Node,
  parent: string | undefined,
  element: ModelElement,
): boolean {
  const attributes = node.source === 'element' ? SHARED_ATTRIBUTES : (['label'] as const)
  const differs = attributes.some(
    (a) => sharedValue(a, node.attributes) !== sharedValue(a, element),
  )
  return differs || (parent !== undefined && parent !== element.parentKey)
}

/** The warning for an edit dropped because the model changed the element after the base was loaded. */
const staleProblem = (key: string): ModelProblem => ({
  code: 'stale_element',
  severity: 'warning',
  message: `${key} changed in the model after this view was opened: the model's newer value is kept and this view's change to it is not saved.`,
  key,
})

function extractC4Elements(
  view: C4Diagram,
  base: C4Diagram | null,
  byKey: ReadonlyMap<string, ModelElement>,
  staleKeys: ReadonlySet<string>,
  out: ModelExtraction,
): C4Reading {
  const now = readC4(view, byKey, out.problems)
  const before = base ? readC4(base, byKey, null) : null
  for (const node of now.nodes.values()) {
    const status = now.status.get(node.id)
    const parent = drawnParent(node, now)
    if (status === 'created') out.createElements.push(createdElement(node, parent))
    const element = byKey.get(node.id)
    if (status !== 'linked' || !element) continue
    const old = before?.nodes.get(node.id)
    if (!before || !old || old.source !== node.source) {
      // New to this view: the model wins and nothing is written.
      if (differsFromModel(node, parent, element))
        out.problems.push({
          code: 'differs_from_model',
          severity: 'warning',
          message: `${node.id} already exists in the model as "${element.label}": the model's attributes are kept.`,
          key: node.id,
        })
      continue
    }
    const changes = elementChanges(node, old, parent, drawnParent(old, before), element)
    if (!Object.keys(changes).length) continue
    if (staleKeys.has(node.id)) out.problems.push(staleProblem(node.id))
    else out.updateElements.push({ key: node.id, changes })
  }
  return now
}

function extractC4Relations(
  view: C4Diagram,
  base: C4Diagram | null,
  model: ArchitectureModel,
  reading: C4Reading,
  out: ModelExtraction,
): void {
  const stored = new Map(model.relations.map((r) => [relationId(r), r]))
  const before = new Map<string, string | undefined>()
  for (const r of base?.relations ?? []) {
    const id = relationId({ fromKey: r.from, toKey: r.to, label: r.label ?? '' })
    if (!before.has(id)) before.set(id, r.technology || undefined)
  }
  const seen = new Set<string>()
  const joined = (id: string) => {
    const status = reading.status.get(id)
    return status === 'linked' || status === 'created'
  }
  for (const r of view.relations) {
    if (!joined(r.from) || !joined(r.to)) continue
    const ref = { fromKey: r.from, toKey: r.to, label: r.label ?? '' }
    const id = relationId(ref)
    if (seen.has(id)) continue
    seen.add(id)
    const technology = r.technology || undefined
    const relation = stored.get(id)
    if (!relation) {
      out.createRelations.push({ ...ref, ...(technology ? { technology } : {}) })
      continue
    }
    if (!before.has(id)) {
      if (technology !== relation.technology)
        out.problems.push({
          code: 'differs_from_model',
          severity: 'warning',
          message: `Relation ${describeRelation(ref)} already exists in the model: its technology is kept.`,
          relation: ref,
        })
      continue
    }
    if (technology !== before.get(id) && technology !== relation.technology)
      out.updateRelations.push({ ...ref, changes: { technology: technology ?? null } })
  }
}

// ── Sequence ────────────────────────────────────────────────────────────────────────────────────

/**
 * Participants are linked only when their id is already a key, and never created. Messages create
 * no relation in v1: a message is one call of one scenario, not a lasting dependency.
 */
function extractSequence(
  view: SequenceDiagram,
  base: SequenceDiagram | null,
  byKey: ReadonlyMap<string, ModelElement>,
  staleKeys: ReadonlySet<string>,
  out: ModelExtraction,
): void {
  const before = new Map<string, string>()
  for (const p of base?.participants ?? []) if (!before.has(p.id)) before.set(p.id, p.label || p.id)
  const seen = new Set<string>()
  for (const p of view.participants) {
    if (seen.has(p.id)) continue
    seen.add(p.id)
    const element = isModelKey(p.id) ? byKey.get(p.id) : undefined
    // No label says nothing: the participant shows its id until the model's label is injected.
    if (!element || !p.label || p.label === element.label) continue
    const old = before.get(p.id)
    if (old === undefined)
      out.problems.push({
        code: 'differs_from_model',
        severity: 'warning',
        message: `${p.id} already exists in the model as "${element.label}": the model's label is kept.`,
        key: p.id,
      })
    else if (p.label === old) continue
    else if (staleKeys.has(p.id)) out.problems.push(staleProblem(p.id))
    else out.updateElements.push({ key: p.id, changes: { label: p.label } })
  }
}

// ── After ───────────────────────────────────────────────────────────────────────────────────────

/** A value with changes applied: a `null` change removes the field. */
function withChanges<T extends object>(value: T, changes: object): T {
  const merged = Object.entries({ ...value, ...changes }).filter(([, v]) => v !== null)
  return Object.fromEntries(merged) as T
}

/** The model as it would be once the extraction is written. */
function modelAfter(model: ArchitectureModel, extraction: ModelExtraction): ArchitectureModel {
  const updates = new Map(extraction.updateElements.map((u) => [u.key, u.changes]))
  const relationUpdates = new Map(extraction.updateRelations.map((u) => [relationId(u), u.changes]))
  return {
    elements: [
      ...model.elements.map((e) => {
        const changes = updates.get(e.key)
        return changes ? withChanges(e, changes) : e
      }),
      ...extraction.createElements,
    ],
    relations: [
      ...model.relations.map((r) => {
        const changes = relationUpdates.get(relationId(r))
        return changes ? withChanges(r, changes) : r
      }),
      ...extraction.createRelations,
    ],
  }
}

/**
 * The problems of the model after the extraction that are about what the extraction touches, so
 * an unrelated problem already in the model never blocks the save of a view. A problem about the
 * whole model (its size) counts only when the extraction creates something.
 */
function touchedProblems(model: ArchitectureModel, extraction: ModelExtraction): ModelProblem[] {
  const keys = new Set([
    ...extraction.createElements.map((e) => e.key),
    ...extraction.updateElements.map((u) => u.key),
  ])
  const relations = new Set(
    [...extraction.createRelations, ...extraction.updateRelations].map(relationId),
  )
  const creates = extraction.createElements.length > 0 || extraction.createRelations.length > 0
  return checkModel(modelAfter(model, extraction)).filter(
    (p) =>
      (p.key !== undefined && keys.has(p.key)) ||
      (p.relation !== undefined && relations.has(relationId(p.relation))) ||
      (p.key === undefined && p.relation === undefined && creates),
  )
}

/**
 * What saving `view` writes into the model.
 *
 * - `base` is the view as the editor loaded it (hydrated at load), `null` for a new view. A shared
 *   attribute or a parent is written only when it changed between `base` and `view`, and differs
 *   from the model. Without the editor's base, the API passes the stored content: a tab that
 *   loaded the view after one model change and saves after a second one would then write back
 *   the first value; `staleKeys` closes that.
 * - `options.staleKeys`: the elements that changed in the model after `base` was loaded. Their
 *   change in this view is dropped with a `stale_element` warning: the model's newer value wins.
 *   It protects elements only: a relation's technology keeps the "changed since `base`" rule (a
 *   follow-up gives relations a revision).
 *
 * Returns elements to create (every C4 box whose id is a free key), elements to update, relations
 * to create and to update, and the problems: the extraction's own warnings (`invalid_key`,
 * `kind_mismatch`, `differs_from_model`, `stale_element`) followed by those `checkModel` finds in
 * the model as it would be after it. An error blocks the save. Views other than C4 and sequence
 * write nothing.
 */
function extractFromView(
  view: UmlSpec,
  base: UmlSpec | null,
  model: ArchitectureModel,
  options: ModelExtractionOptions = {},
): ModelExtraction {
  const out = emptyExtraction()
  const byKey = modelIndex(model)
  const staleKeys = options.staleKeys ?? NO_KEYS
  if (view.kind === 'c4') {
    const before = base?.kind === 'c4' ? base : null
    const reading = extractC4Elements(view, before, byKey, staleKeys, out)
    extractC4Relations(view, before, model, reading, out)
  } else if (view.kind === 'sequence') {
    const before = base?.kind === 'sequence' ? base : null
    extractSequence(view, before, byKey, staleKeys, out)
  } else return out
  out.problems.push(...touchedProblems(model, out))
  return out
}

export {
  extractFromView,
  type ModelElementChanges,
  type ModelExtraction,
  type ModelExtractionOptions,
  type ModelRelationChanges,
  modelAfter,
}
