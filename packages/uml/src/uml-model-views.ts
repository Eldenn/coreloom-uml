// How a C4 view or a sequence diagram shows the architecture model: an element of the view is the
// model element whose key is its id. `hydrateView` puts the model's shared attributes into a view
// on read; `uml-model-extract.ts` takes them back on save.
import type { C4Diagram, C4Element, SequenceDiagram, UmlSpec } from './uml.ts'
import {
  type ArchitectureModel,
  isModelElementKind,
  type ModelElement,
  type ModelElementKind,
  relationId,
} from './uml-model.ts'

/** The attributes the model holds for every view: injected on read, taken back on save. */
const SHARED_ATTRIBUTES = ['label', 'description', 'technology', 'external', 'shape'] as const
type SharedAttribute = (typeof SHARED_ATTRIBUTES)[number]

/** Boundary kinds that are elements of the model (an enterprise or a plain boundary is not). */
const MODEL_BOUNDARY_KINDS = ['system', 'container'] as const

const isModelBoundaryKind = (kind: string | undefined): kind is ModelElementKind =>
  kind !== undefined &&
  (MODEL_BOUNDARY_KINDS as readonly string[]).includes(kind) &&
  isModelElementKind(kind)

/**
 * A box of a C4 view that can be a model element: an element, or a system or container boundary
 * (which only carries a label). The first box of an id wins: an element before a boundary.
 */
interface C4Node {
  id: string
  kind: ModelElementKind
  source: 'element' | 'boundary'
  /** The attributes the box carries: all of them for an element, the label for a boundary. */
  attributes: Partial<Pick<ModelElement, SharedAttribute>>
  /** The id of the boundary the box is drawn in. */
  drawnIn?: string
}

function c4Nodes(view: C4Diagram): Map<string, C4Node> {
  const nodes = new Map<string, C4Node>()
  for (const e of view.elements) {
    if (nodes.has(e.id) || !isModelElementKind(e.kind)) continue
    const { label, description, technology, external, shape } = e
    nodes.set(e.id, {
      id: e.id,
      kind: e.kind,
      source: 'element',
      attributes: { label, description, technology, external, shape },
      ...(e.boundary !== undefined ? { drawnIn: e.boundary } : {}),
    })
  }
  for (const b of view.boundaries ?? []) {
    if (nodes.has(b.id) || !isModelBoundaryKind(b.kind)) continue
    nodes.set(b.id, {
      id: b.id,
      kind: b.kind,
      source: 'boundary',
      attributes: { label: b.label },
      ...(b.parent !== undefined ? { drawnIn: b.parent } : {}),
    })
  }
  return nodes
}

/** Each boundary's parent boundary, by id (the first boundary of an id wins). */
function boundaryParents(view: C4Diagram): Map<string, string | undefined> {
  const parents = new Map<string, string | undefined>()
  for (const b of view.boundaries ?? []) if (!parents.has(b.id)) parents.set(b.id, b.parent)
  return parents
}

/**
 * The first boundary, from `start` up the boundaries' `parent` chain, that `isModel` accepts: the
 * model element a box drawn in `start` sits in, through any plain sub-boundaries drawn around it.
 */
function enclosingModelBoundary(
  start: string | undefined,
  parents: ReadonlyMap<string, string | undefined>,
  isModel: (id: string) => boolean,
): string | undefined {
  const seen = new Set<string>()
  let current = start
  while (current !== undefined && !seen.has(current)) {
    if (isModel(current)) return current
    seen.add(current)
    current = parents.get(current)
  }
  return undefined
}

/**
 * A shared attribute as compared between a view and the model: an empty text is no text, a box
 * is the default shape, and an element is internal unless it says it is external.
 */
function sharedValue(
  attribute: SharedAttribute,
  values: Partial<Pick<ModelElement, SharedAttribute>>,
): string | boolean | undefined {
  if (attribute === 'external') return values.external === true
  if (attribute === 'shape') return values.shape ?? 'box'
  const value = values[attribute]
  return value === '' ? undefined : value
}

/** The model's element of that key, when it is of that kind (a box drawn as another kind isn't). */
function linkedElement(
  byKey: ReadonlyMap<string, ModelElement>,
  id: string,
  kind: string,
): ModelElement | undefined {
  const element = byKey.get(id)
  return element?.kind === kind ? element : undefined
}

function modelIndex(model: ArchitectureModel): Map<string, ModelElement> {
  const byKey = new Map<string, ModelElement>()
  for (const element of model.elements) if (!byKey.has(element.key)) byKey.set(element.key, element)
  return byKey
}

function hydrateElement(e: C4Element, element: ModelElement, boundary: string | undefined) {
  const { description, technology, external, shape, boundary: drawn, ...rest } = e
  return {
    ...rest,
    label: element.label,
    ...(element.description ? { description: element.description } : {}),
    ...(element.technology ? { technology: element.technology } : {}),
    ...(element.external ? { external: true } : {}),
    ...(element.shape ? { shape: element.shape } : {}),
    ...(boundary !== undefined ? { boundary } : {}),
  } satisfies C4Element
}

/**
 * Where a box whose model parent is `parentKey` is drawn: in the parent's boundary when the view
 * draws the parent as a linked boundary, unless the box already sits inside it (through plain
 * sub-boundaries); as drawn otherwise. `self` is the box's own boundary id, never made its own
 * ancestor.
 */
function placement(
  drawnIn: string | undefined,
  parentKey: string | undefined,
  linked: ReadonlySet<string>,
  parents: ReadonlyMap<string, string | undefined>,
  self?: string,
): string | undefined {
  if (parentKey === undefined || !linked.has(parentKey)) return drawnIn
  if (enclosingModelBoundary(drawnIn, parents, (id) => linked.has(id)) === parentKey) return drawnIn
  if (self !== undefined && enclosingModelBoundary(parentKey, parents, (id) => id === self))
    return drawnIn
  return parentKey
}

function hydrateC4(source: C4Diagram, model: ArchitectureModel): C4Diagram {
  // A deep copy: nothing of the output is shared with the input.
  const view = structuredClone(source)
  const byKey = modelIndex(model)
  const parents = boundaryParents(view)
  const boundaryElement = new Map<string, ModelElement>()
  for (const b of view.boundaries ?? []) {
    const element = isModelBoundaryKind(b.kind) ? linkedElement(byKey, b.id, b.kind) : undefined
    if (element && !boundaryElement.has(b.id)) boundaryElement.set(b.id, element)
  }
  const linkedBoundaries = new Set(boundaryElement.keys())
  const linkedIds = new Set(linkedBoundaries)
  const elements = view.elements.map((e) => {
    const element = linkedElement(byKey, e.id, e.kind)
    if (!element) return e
    linkedIds.add(e.id)
    const boundary = placement(e.boundary, element.parentKey, linkedBoundaries, parents)
    return hydrateElement(e, element, boundary)
  })
  const boundaries = view.boundaries?.map((b) => {
    const element = boundaryElement.get(b.id)
    if (!element) return b
    const { parent: drawn, ...rest } = b
    const parent = placement(drawn, element.parentKey, linkedBoundaries, parents, b.id)
    return { ...rest, label: element.label, ...(parent !== undefined ? { parent } : {}) }
  })
  const relations = new Map(model.relations.map((r) => [relationId(r), r]))
  return {
    ...view,
    elements,
    ...(boundaries ? { boundaries } : {}),
    relations: view.relations.map((r) => {
      if (!linkedIds.has(r.from) || !linkedIds.has(r.to)) return r
      const stored = relations.get(
        relationId({ fromKey: r.from, toKey: r.to, label: r.label ?? '' }),
      )
      if (!stored) return r
      const { technology, ...rest } = r
      return { ...rest, ...(stored.technology ? { technology: stored.technology } : {}) }
    }),
  }
}

function hydrateSequence(source: SequenceDiagram, model: ArchitectureModel): SequenceDiagram {
  const view = structuredClone(source)
  const byKey = modelIndex(model)
  return {
    ...view,
    participants: view.participants.map((p) => {
      const element = byKey.get(p.id)
      return element ? { ...p, label: element.label } : p
    }),
  }
}

/**
 * The view as the model says it should read: each linked element gets the model's label,
 * description, technology, external flag and shape (an attribute the model lacks is removed), and
 * is drawn in its parent's boundary when the view draws that parent as a boundary and the box is
 * not already inside it (plain sub-boundaries drawn inside the parent's are kept); a linked system
 * or container boundary gets the model's label and, the same way, its parent; a linked relation
 * gets the model's technology; a linked sequence participant gets the model's label. Nothing is
 * added or removed, and a box drawn as another kind than the model's stays as drawn. A C4 or
 * sequence view comes back as a deep copy, sharing nothing with the input, which is never mutated;
 * views of other kinds come back as they are. Hydrating twice gives the same view.
 */
function hydrateView(view: UmlSpec, model: ArchitectureModel): UmlSpec {
  if (view.kind === 'c4') return hydrateC4(view, model)
  if (view.kind === 'sequence') return hydrateSequence(view, model)
  return view
}

/**
 * The keys of the model's elements a view draws, by the rules of `hydrateView`: a C4 element or a
 * system or container boundary whose id is a key of the same kind, a sequence participant whose
 * id is a key. Empty for every other kind. What the API indexes as the views an element appears in.
 */
function linkedKeys(
  view: UmlSpec,
  model: { elements: readonly Pick<ModelElement, 'key' | 'kind'>[] },
): Set<string> {
  const kindOf = new Map<string, string>()
  for (const { key, kind } of model.elements) if (!kindOf.has(key)) kindOf.set(key, kind)
  const keys = new Set<string>()
  if (view.kind === 'c4') {
    for (const e of view.elements) if (kindOf.get(e.id) === e.kind) keys.add(e.id)
    for (const b of view.boundaries ?? [])
      if (isModelBoundaryKind(b.kind) && kindOf.get(b.id) === b.kind) keys.add(b.id)
  } else if (view.kind === 'sequence') {
    for (const p of view.participants) if (kindOf.has(p.id)) keys.add(p.id)
  }
  return keys
}

export {
  boundaryParents,
  type C4Node,
  c4Nodes,
  enclosingModelBoundary,
  hydrateView,
  isModelBoundaryKind,
  linkedElement,
  linkedKeys,
  MODEL_BOUNDARY_KINDS,
  modelIndex,
  SHARED_ATTRIBUTES,
  type SharedAttribute,
  sharedValue,
}
