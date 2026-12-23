// The adoption of an architecture's existing views into its project's architecture model: what
// linking it would create or link, and what must be settled first (one id meaning two things, ids
// that can't be keys). A pure analysis: it reads the model and the views and writes nothing; the
// API answers it as it is and applies the owner's choices one item at a time.
import type { C4Diagram, SequenceDiagram, UmlSpec } from './uml.ts'
import {
  type ArchitectureModel,
  compareRelations,
  compareText,
  isModelKey,
  MODEL_ELEMENT_KINDS,
  type ModelElement,
  type ModelElementKind,
  type ModelElementShape,
  type ModelRelationRef,
  relationId,
} from './uml-model.ts'
import {
  boundaryParents,
  type C4Node,
  c4Nodes,
  enclosingModelBoundary,
  modelIndex,
  sharedValue,
} from './uml-model-views.ts'

interface AdoptionViewInput {
  diagramId: string
  title: string
  /** The view's content, `null` when the stored content doesn't read as a diagram. */
  content: UmlSpec | null
}

interface AdoptionArchitectureInput {
  architectureId: string
  architectureTitle: string
  views: readonly AdoptionViewInput[]
}

interface AdoptionInput {
  model: ArchitectureModel
  /** The project's architectures that are not linked yet, with their views. */
  architectures: readonly AdoptionArchitectureInput[]
}

/** Where something was seen: one view of one architecture. */
interface AdoptionViewRef {
  architectureId: string
  architectureTitle: string
  diagramId: string
  title: string
}

/** An element adopting the views would create, or link to when the model already holds it. */
interface AdoptionElement {
  key: string
  kind: ModelElementKind
  label: string
  description?: string
  technology?: string
  external?: boolean
  shape?: ModelElementShape
  /** The system or container frame the box is drawn in. */
  parentKey?: string
  /**
   * The model already holds this key with this kind and label: adopting links the views to it and
   * the attributes are the model's.
   */
  inModel: boolean
  views: AdoptionViewRef[]
}

/** A relation drawn between two adopted (or already modelled) elements. */
interface AdoptionRelation extends ModelRelationRef {
  technology?: string
  /** The model already stores this relation. */
  inModel: boolean
  views: AdoptionViewRef[]
}

/** One reading of a colliding id: a kind and a label, and where it is seen. */
interface AdoptionVariant {
  kind: ModelElementKind
  label: string
  /** The model's own element; its `views` are those drawing it the model's way. */
  inModel: boolean
  views: AdoptionViewRef[]
}

/** One id drawn as different things: it is renamed in a view before anything links. */
interface AdoptionCollision {
  key: string
  /** What differs between the variants. */
  fields: ('kind' | 'label')[]
  variants: AdoptionVariant[]
}

/** A box whose id can't be a model key: it stays out of the model unless renamed. */
interface AdoptionInvalidId {
  id: string
  views: AdoptionViewRef[]
}

/** A sequence participant whose id is a key: it would link once its architecture is linked. */
interface AdoptionParticipant {
  key: string
  /** Linked to a model element, to an element of this plan, or to an id still in collision. */
  target: 'model' | 'proposed' | 'collision'
  /** The labels drawn for it, distinct, empty ones left out. */
  labels: string[]
  views: AdoptionViewRef[]
}

/** An attribute that is not part of a collision but is drawn more than one way. */
type AdoptionDifferenceField =
  | 'description'
  | 'technology'
  | 'shape'
  | 'external'
  | 'participantLabel'

/** One value of a differing attribute, and where it is drawn. */
interface AdoptionDifferenceValue {
  /** `null`: the model's element holds no value. */
  value: string | boolean | null
  /** The model's own value (always first when the model holds the element). */
  inModel: boolean
  views: AdoptionViewRef[]
}

/**
 * An attribute of an element (or the label of a sequence participant) drawn with different values
 * across views, or other than the model's value. Unlike a collision it blocks nothing: at the link
 * the model's value wins, and for a new element the first view's value does (`elements`). It is
 * there so the owner sees it before linking.
 */
interface AdoptionDifference {
  key: string
  field: AdoptionDifferenceField
  values: AdoptionDifferenceValue[]
}

interface AdoptionPlan {
  elements: AdoptionElement[]
  relations: AdoptionRelation[]
  collisions: AdoptionCollision[]
  /** Settled ids whose other attributes differ, by key then field. */
  differences: AdoptionDifference[]
  invalidIds: AdoptionInvalidId[]
  participants: AdoptionParticipant[]
  /** Views whose content doesn't read: nothing of them is in the plan. */
  unreadableViews: AdoptionViewRef[]
}

interface Sighting {
  node: C4Node
  view: AdoptionViewRef
  /** The key-shaped system or container frame the box is drawn in, if any. */
  frame?: string
}

interface RelationSighting {
  ref: ModelRelationRef
  technology?: string
  view: AdoptionViewRef
}

interface Reading {
  sightings: Map<string, Sighting[]>
  invalid: Map<string, AdoptionViewRef[]>
  relations: Map<string, RelationSighting[]>
  participants: Map<string, { labels: string[]; views: AdoptionViewRef[] }>
  /** Each labelled participant whose id is a key, with its view. */
  participantLabels: Map<string, { label: string; view: AdoptionViewRef }[]>
  unreadable: AdoptionViewRef[]
}

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/** A box's label as it would enter the model: an unlabelled box is named after its id. */
const drawnLabel = (node: C4Node) => node.attributes.label || node.id

function readC4(view: C4Diagram, ref: AdoptionViewRef, out: Reading): void {
  const nodes = c4Nodes(view)
  const parents = boundaryParents(view)
  const isFrame = (id: string) => nodes.get(id)?.source === 'boundary' && isModelKey(id)
  for (const node of nodes.values()) {
    if (!isModelKey(node.id)) {
      push(out.invalid, node.id, ref)
      continue
    }
    const frame = enclosingModelBoundary(node.drawnIn, parents, isFrame)
    push(out.sightings, node.id, { node, view: ref, ...(frame !== undefined ? { frame } : {}) })
  }
  const seen = new Set<string>()
  for (const r of view.relations) {
    if (!isModelKey(r.from) || !isModelKey(r.to) || !nodes.has(r.from) || !nodes.has(r.to)) continue
    const relation = { fromKey: r.from, toKey: r.to, label: r.label ?? '' }
    const id = relationId(relation)
    if (seen.has(id)) continue
    seen.add(id)
    push(out.relations, id, {
      ref: relation,
      ...(r.technology ? { technology: r.technology } : {}),
      view: ref,
    })
  }
}

function readSequence(view: SequenceDiagram, ref: AdoptionViewRef, out: Reading): void {
  const seen = new Set<string>()
  for (const p of view.participants) {
    if (seen.has(p.id) || !isModelKey(p.id)) continue
    seen.add(p.id)
    const known = out.participants.get(p.id) ?? { labels: [], views: [] }
    known.views.push(ref)
    if (p.label && !known.labels.includes(p.label)) known.labels.push(p.label)
    if (p.label) push(out.participantLabels, p.id, { label: p.label, view: ref })
    out.participants.set(p.id, known)
  }
}

const byId = <T extends { id: string }>(a: T, b: T) => compareText(a.id, b.id)

/** Every view, architectures by id then views by id, so no output follows the input's order. */
function readViews(architectures: readonly AdoptionArchitectureInput[]): Reading {
  const out: Reading = {
    sightings: new Map(),
    invalid: new Map(),
    relations: new Map(),
    participants: new Map(),
    participantLabels: new Map(),
    unreadable: [],
  }
  const sorted = [...architectures]
    .map((a) => ({ ...a, id: a.architectureId }))
    .sort((a, b) => byId(a, b) || compareText(a.architectureTitle, b.architectureTitle))
  for (const architecture of sorted) {
    const views = [...architecture.views]
      .map((v) => ({ ...v, id: v.diagramId }))
      .sort((a, b) => byId(a, b) || compareText(a.title, b.title))
    for (const view of views) {
      const ref: AdoptionViewRef = {
        architectureId: architecture.architectureId,
        architectureTitle: architecture.architectureTitle,
        diagramId: view.diagramId,
        title: view.title,
      }
      if (!view.content) out.unreadable.push(ref)
      else if (view.content.kind === 'c4') readC4(view.content, ref, out)
      else if (view.content.kind === 'sequence') readSequence(view.content, ref, out)
    }
  }
  return out
}

/** The kind and label readings of one id, the model's first, or `null` when they all agree. */
function collision(
  key: string,
  sightings: readonly Sighting[],
  element: ModelElement | undefined,
): AdoptionCollision | null {
  const variants: AdoptionVariant[] = element
    ? [{ kind: element.kind, label: element.label, inModel: true, views: [] }]
    : []
  for (const s of sightings) {
    const label = drawnLabel(s.node)
    const variant = variants.find((v) => v.kind === s.node.kind && v.label === label)
    if (variant) {
      if (!variant.views.includes(s.view)) variant.views.push(s.view)
    } else variants.push({ kind: s.node.kind, label, inModel: false, views: [s.view] })
  }
  if (variants.length < 2) return null
  const fields: AdoptionCollision['fields'] = []
  if (new Set(variants.map((v) => v.kind)).size > 1) fields.push('kind')
  if (new Set(variants.map((v) => v.label)).size > 1) fields.push('label')
  variants.sort(
    (a, b) =>
      Number(b.inModel) - Number(a.inModel) ||
      compareText(a.kind, b.kind) ||
      compareText(a.label, b.label),
  )
  return { key, fields, variants }
}

/** The first value the views give an attribute (an empty text, `false` or nothing gives none). */
function firstValue<T>(sightings: readonly Sighting[], read: (s: Sighting) => T | undefined) {
  for (const s of sightings) {
    const value = read(s)
    if (value !== undefined && value !== '' && value !== false) return value
  }
  return undefined
}

function modelledElement(element: ModelElement, views: AdoptionViewRef[]): AdoptionElement {
  const { key, kind, label, description, technology, external, shape, parentKey } = element
  return {
    key,
    kind,
    label,
    ...(description ? { description } : {}),
    ...(technology ? { technology } : {}),
    ...(external ? { external: true } : {}),
    ...(shape ? { shape } : {}),
    ...(parentKey !== undefined ? { parentKey } : {}),
    inModel: true,
    views,
  }
}

/** A new element: the first view's kind and label, each other attribute's first value. */
function proposedElement(
  sightings: readonly Sighting[],
  kinds: ReadonlyMap<string, ModelElementKind>,
): AdoptionElement {
  const [first] = sightings as [Sighting, ...Sighting[]]
  const allowed: readonly string[] = MODEL_ELEMENT_KINDS[first.node.kind].parentKinds
  const parentKey = firstValue(sightings, (s) => {
    const kind = s.frame === undefined ? undefined : kinds.get(s.frame)
    return kind !== undefined && allowed.includes(kind) ? s.frame : undefined
  })
  const description = firstValue(sightings, (s) => s.node.attributes.description)
  const technology = firstValue(sightings, (s) => s.node.attributes.technology)
  const external = firstValue(sightings, (s) => s.node.attributes.external)
  const shape = firstValue(sightings, (s) => s.node.attributes.shape)
  return {
    key: first.node.id,
    kind: first.node.kind,
    label: drawnLabel(first.node),
    ...(description ? { description } : {}),
    ...(technology ? { technology } : {}),
    ...(external ? { external: true } : {}),
    ...(shape ? { shape } : {}),
    ...(parentKey !== undefined ? { parentKey } : {}),
    inModel: false,
    views: [...new Set(sightings.map((s) => s.view))],
  }
}

type Drawn = { value: string | boolean; view: AdoptionViewRef }

/**
 * The values of one attribute, the reference first, or `null` when there is no difference. Only
 * the values a view states count (a view that leaves an attribute out shows the model's once
 * linked). With a reference (the model's value, `null` for none, or the label a participant will
 * show), every stated value is compared to it; without one, between themselves.
 */
function difference(
  key: string,
  field: AdoptionDifferenceField,
  drawn: readonly Drawn[],
  reference: AdoptionDifferenceValue | undefined,
): AdoptionDifference | null {
  const values: AdoptionDifferenceValue[] = reference
    ? [{ ...reference, views: [...reference.views] }]
    : []
  for (const d of drawn) {
    const found = values.find((v) => v.value === d.value)
    if (found) {
      if (!found.views.includes(d.view)) found.views.push(d.view)
    } else values.push({ value: d.value, inModel: false, views: [d.view] })
  }
  return values.length < 2 ? null : { key, field, values }
}

/** The stated values of one attribute of a box across its sightings. */
function stated(
  sightings: readonly Sighting[],
  read: (s: Sighting) => string | boolean | undefined,
): Drawn[] {
  const out: Drawn[] = []
  for (const s of sightings) {
    const value = read(s)
    if (value !== undefined && value !== '' && value !== false) out.push({ value, view: s.view })
  }
  return out
}

const BOX_FIELDS = ['description', 'technology', 'shape', 'external'] as const

/**
 * An attribute of a box the model holds, each side read as the model reads it (`sharedValue`): a
 * box that doesn't say it is external is internal, and one that states no shape is a plain box.
 * Every view states those two, and once linked every view shows the model's, so a view that draws
 * the model's external element as internal, or its database as a plain box, differs. A frame
 * carries a label only, so it states none of them.
 */
function modelledDifference(
  key: string,
  field: (typeof BOX_FIELDS)[number],
  sightings: readonly Sighting[],
  element: ModelElement,
): AdoptionDifference | null {
  const drawn: Drawn[] = []
  for (const s of sightings) {
    if (s.node.source === 'boundary') continue
    const value = sharedValue(field, s.node.attributes)
    if (value !== undefined) drawn.push({ value, view: s.view })
  }
  const value = sharedValue(field, element) ?? null
  return difference(key, field, drawn, { value, inModel: true, views: [] })
}

/**
 * The attributes of the settled boxes and the participant labels that differ. A participant is
 * compared to the label its element will show: the model's, or the new element's (first view).
 */
function differences(
  settled: ReadonlyMap<string, readonly Sighting[]>,
  participantLabels: Reading['participantLabels'],
  elements: readonly AdoptionElement[],
  byKey: ReadonlyMap<string, ModelElement>,
  colliding: ReadonlySet<string>,
): AdoptionDifference[] {
  const out: AdoptionDifference[] = []
  for (const [key, sightings] of settled) {
    const element = byKey.get(key)
    for (const field of BOX_FIELDS) {
      const found = element
        ? modelledDifference(key, field, sightings, element)
        : difference(
            key,
            field,
            stated(sightings, (s) => s.node.attributes[field]),
            undefined,
          )
      if (found) out.push(found)
    }
  }
  const adopted = new Map(elements.map((e) => [e.key, e]))
  for (const [key, labels] of participantLabels) {
    // A participant of a colliding id waits for the collision; one of no element links to nothing.
    if (colliding.has(key)) continue
    const modelled = byKey.get(key)
    const proposed = adopted.get(key)
    const reference: AdoptionDifferenceValue | undefined = modelled
      ? { value: modelled.label, inModel: true, views: [] }
      : proposed && { value: proposed.label, inModel: false, views: proposed.views }
    if (!reference) continue
    const drawn = labels.map((d) => ({ value: d.label, view: d.view }))
    const found = difference(key, 'participantLabel', drawn, reference)
    if (found) out.push(found)
  }
  return out.sort((a, b) => compareText(a.key, b.key) || compareText(a.field, b.field))
}

function proposedRelation(
  sightings: readonly RelationSighting[],
  stored: ReadonlySet<string>,
): AdoptionRelation {
  const [first] = sightings as [RelationSighting, ...RelationSighting[]]
  const technology = sightings.find((s) => s.technology)?.technology
  return {
    ...first.ref,
    ...(technology ? { technology } : {}),
    inModel: stored.has(relationId(first.ref)),
    views: sightings.map((s) => s.view),
  }
}

/**
 * What adopting the given architectures' views into the model would do, written nowhere.
 *
 * - `elements`: every C4 box and system or container frame whose id is a key, grouped by id: a new
 *   element (the first view's kind and label, an unlabelled box named after its id, and each other
 *   attribute's first value; its parent is the first system or container frame it is drawn in,
 *   through plain sub-boundaries, of a kind its own kind allows), or the model's element of that
 *   key when the views draw it with the model's kind and label (`inModel`).
 * - `relations`: the C4 relations whose two ends are such elements, by `(fromKey, toKey, label)`,
 *   with the first technology drawn and whether the model already stores them.
 * - `collisions`: the ids drawn with different kinds or labels across views and architectures, or
 *   other than the model's element of that key; each lists every reading and its views. Neither
 *   the id nor its relations are in `elements` and `relations` until it is settled.
 * - `invalidIds`: the boxes whose id `isModelKey` refuses, with where they are.
 * - `differences`: for the settled ids, a description, technology, shape or `external` stated
 *   other than the model's value or, for a new element, two ways across views; and the labels of
 *   sequence participants other than the label their element will show. They block nothing: once
 *   linked, the model's value wins (the model is the authority), and a new element takes its first
 *   view's value, as `elements` says. They are listed so the owner sees them first. A box that
 *   doesn't say it is external is internal, and one without a shape is a plain box, so for an
 *   element the model holds every box states both (the model's external element drawn internal
 *   differs, and its database drawn as a plain box; a frame, which has a label only, states none);
 *   for a new element only a box that says so states them, since the element takes the first value
 *   a view gives.
 * - `participants`: the sequence participants whose id is the key of a model element, of an
 *   element of the plan, or of a colliding id: those link once their architecture is linked.
 * - `unreadableViews`: views given without content.
 *
 * Views are read architecture by architecture, then view by view, each in id order, and every
 * list is sorted by key (or id): the same input in any order gives the same plan. Other diagram
 * kinds are ignored.
 */
function adoptionPlan(input: AdoptionInput): AdoptionPlan {
  const byKey = modelIndex(input.model)
  const reading = readViews(input.architectures)
  const keys = [...reading.sightings.keys()].sort(compareText)
  const collisions: AdoptionCollision[] = []
  const settled = new Map<string, Sighting[]>()
  for (const key of keys) {
    const sightings = reading.sightings.get(key) ?? []
    const found = collision(key, sightings, byKey.get(key))
    if (found) collisions.push(found)
    else settled.set(key, sightings)
  }
  const kinds = new Map([...settled].map(([key, s]) => [key, s[0]?.node.kind as ModelElementKind]))
  const elements = [...settled].map(([key, sightings]) => {
    const element = byKey.get(key)
    const views = [...new Set(sightings.map((s) => s.view))]
    return element ? modelledElement(element, views) : proposedElement(sightings, kinds)
  })
  const stored = new Set(input.model.relations.map(relationId))
  const relations = [...reading.relations.values()]
    .filter(([s]) => s !== undefined && kinds.has(s.ref.fromKey) && kinds.has(s.ref.toKey))
    .map((sightings) => proposedRelation(sightings, stored))
    .sort(compareRelations)
  const colliding = new Set(collisions.map((c) => c.key))
  const participants: AdoptionParticipant[] = []
  for (const [key, { labels, views }] of reading.participants) {
    const target = colliding.has(key)
      ? 'collision'
      : byKey.has(key)
        ? 'model'
        : settled.has(key)
          ? 'proposed'
          : null
    if (target) participants.push({ key, target, labels: labels.sort(compareText), views })
  }
  return {
    elements,
    relations,
    collisions,
    differences: differences(settled, reading.participantLabels, elements, byKey, colliding),
    invalidIds: [...reading.invalid]
      .map(([id, views]) => ({ id, views }))
      .sort((a, b) => compareText(a.id, b.id)),
    participants: participants.sort((a, b) => compareText(a.key, b.key)),
    unreadableViews: reading.unreadable,
  }
}

export {
  type AdoptionArchitectureInput,
  type AdoptionCollision,
  type AdoptionDifference,
  type AdoptionDifferenceField,
  type AdoptionDifferenceValue,
  type AdoptionElement,
  type AdoptionInput,
  type AdoptionInvalidId,
  type AdoptionParticipant,
  type AdoptionPlan,
  type AdoptionRelation,
  type AdoptionVariant,
  type AdoptionViewInput,
  type AdoptionViewRef,
  adoptionPlan,
}
