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
    const kind = b.kind
    if (nodes.has(b.id) || kind === undefined) continue
    if (!(MODEL_BOUNDARY_KINDS as readonly string[]).includes(kind) || !isModelElementKind(kind))
      continue
    nodes.set(b.id, {
      id: b.id,
      kind,
      source: 'boundary',
      attributes: { label: b.label },
      ...(b.parent !== undefined ? { drawnIn: b.parent } : {}),
    })
  }
  return nodes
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

function hydrateElement(
  e: C4Element,
  element: ModelElement,
  linkedBoundaries: ReadonlySet<string>,
): C4Element {
  const { description, technology, external, shape, ...rest } = e
  const parent = element.parentKey
  return {
    ...rest,
    label: element.label,
    ...(element.description ? { description: element.description } : {}),
    ...(element.technology ? { technology: element.technology } : {}),
    ...(element.external ? { external: true } : {}),
    ...(element.shape ? { shape: element.shape } : {}),
    ...(parent !== undefined && linkedBoundaries.has(parent) ? { boundary: parent } : {}),
  }
}

function hydrateC4(view: C4Diagram, model: ArchitectureModel): C4Diagram {
  const byKey = modelIndex(model)
  const boundaries = (view.boundaries ?? []).map((b) => {
    const element = b.kind ? linkedElement(byKey, b.id, b.kind) : undefined
    const linked =
      element !== undefined && (MODEL_BOUNDARY_KINDS as readonly string[]).includes(element.kind)
    return { boundary: linked ? { ...b, label: element.label } : { ...b }, linked }
  })
  const linkedBoundaries = new Set(boundaries.filter((b) => b.linked).map((b) => b.boundary.id))
  const linkedIds = new Set<string>()
  const elements = view.elements.map((e) => {
    const element = linkedElement(byKey, e.id, e.kind)
    if (!element) return { ...e }
    linkedIds.add(e.id)
    return hydrateElement(e, element, linkedBoundaries)
  })
  for (const id of linkedBoundaries) linkedIds.add(id)
  const relations = new Map(model.relations.map((r) => [relationId(r), r]))
  return {
    ...view,
    elements,
    ...(view.boundaries ? { boundaries: boundaries.map((b) => b.boundary) } : {}),
    relations: view.relations.map((r) => {
      if (!linkedIds.has(r.from) || !linkedIds.has(r.to)) return { ...r }
      const stored = relations.get(
        relationId({ fromKey: r.from, toKey: r.to, label: r.label ?? '' }),
      )
      if (!stored) return { ...r }
      const { technology, ...rest } = r
      return { ...rest, ...(stored.technology ? { technology: stored.technology } : {}) }
    }),
  }
}

function hydrateSequence(view: SequenceDiagram, model: ArchitectureModel): SequenceDiagram {
  const byKey = modelIndex(model)
  return {
    ...view,
    participants: view.participants.map((p) => {
      const element = byKey.get(p.id)
      return element ? { ...p, label: element.label } : { ...p }
    }),
  }
}

/**
 * The view as the model says it should read: each linked element gets the model's label,
 * description, technology, external flag and shape (an attribute the model lacks is removed), and
 * is drawn in its parent's boundary when the view draws that parent as a boundary; a linked
 * relation gets the model's technology; a linked sequence participant gets the model's label.
 * Nothing is added or removed, and a box drawn as another kind than the model's stays as drawn.
 * Views of other kinds come back unchanged. The input is never mutated.
 */
function hydrateView(view: UmlSpec, model: ArchitectureModel): UmlSpec {
  if (view.kind === 'c4') return hydrateC4(view, model)
  if (view.kind === 'sequence') return hydrateSequence(view, model)
  return view
}

export {
  type C4Node,
  c4Nodes,
  hydrateView,
  linkedElement,
  MODEL_BOUNDARY_KINDS,
  modelIndex,
  SHARED_ATTRIBUTES,
  type SharedAttribute,
  sharedValue,
}
