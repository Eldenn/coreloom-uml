// Deleting an element or a relation from the architecture model, or relabelling a relation,
// rewrites the views that draw it: a box or a relation left in a linked view would join the model
// again at its next save. These are the pure rewrites of one view; the API runs them over every
// linked view of the project, in the transaction of the model's write.
import type { C4Diagram, C4Relation, SequenceDiagram, SequenceStep, UmlSpec } from './uml.ts'
import type { ModelElement, ModelElementKind, ModelRelationRef } from './uml-model.ts'
import { isModelBoundaryKind, linkedKeys } from './uml-model-views.ts'

const MODEL_REMOVE_ERROR_CODES = ['participant_in_use'] as const
type ModelRemoveErrorCode = (typeof MODEL_REMOVE_ERROR_CODES)[number]

/** Why `removeElementFromView` refused: a step of the sequence still names the participant. */
class ModelRemoveError extends Error {
  readonly code: ModelRemoveErrorCode
  readonly key: string

  constructor(code: ModelRemoveErrorCode, key: string) {
    super(`${key} is still named by a step of the sequence.`)
    this.name = 'ModelRemoveError'
    this.code = code
    this.key = key
  }
}

/**
 * Whether a view draws a box of that id: a C4 element or boundary, or a sequence participant (the
 * boxes `renameKeyInView` rewrites, so the views a key change would rewrite).
 */
function drawsKey(view: UmlSpec, key: string): boolean {
  if (view.kind === 'c4')
    return (
      view.elements.some((e) => e.id === key) || (view.boundaries ?? []).some((b) => b.id === key)
    )
  if (view.kind === 'sequence') return view.participants.some((p) => p.id === key)
  return false
}

/** Every participant id the steps name, inside nested blocks too. */
function namedInSteps(steps: readonly SequenceStep[], out = new Set<string>()): Set<string> {
  for (const step of steps) {
    if (step.type === 'message') {
      out.add(step.from)
      out.add(step.to)
    } else if (step.type === 'note') {
      for (const id of step.participants) out.add(id)
    } else if (step.type === 'activation') {
      out.add(step.participant)
    } else {
      for (const section of step.sections) namedInSteps(section.steps, out)
    }
  }
  return out
}

/** The element `removeElementFromView` removes: its key and its kind in the model. */
type RemovedElement = Pick<ModelElement, 'key' | 'kind'>

function removeFromC4(source: C4Diagram, { key, kind }: RemovedElement): C4Diagram {
  // Only a box the model links (`linkedKeys`): an element of the same kind, or a system or
  // container boundary of the same kind. A box of another kind with that id is not the element:
  // it stays, with its relations.
  const box = source.elements.some((e) => e.id === key && e.kind === kind)
  const frame = (source.boundaries ?? []).some(
    (b) => b.id === key && isModelBoundaryKind(b.kind) && b.kind === kind,
  )
  if (!box && !frame) return source
  const touches = (r: C4Relation) => r.from === key || r.to === key
  const view = structuredClone(source)
  // The children of a removed boundary move to its own parent boundary, or out of any.
  const removed = frame ? view.boundaries?.find((b) => b.id === key) : undefined
  const moveTo = removed?.parent === key ? undefined : removed?.parent
  const elements = view.elements
    .filter((e) => !(box && e.id === key))
    .map((e) => {
      if (!frame || e.boundary !== key) return e
      const { boundary: _removed, ...rest } = e
      return moveTo === undefined ? rest : { ...rest, boundary: moveTo }
    })
  const boundaries = view.boundaries
    ?.filter((b) => !(frame && b.id === key))
    .map((b) => {
      if (!frame || b.parent !== key) return b
      const { parent: _removed, ...rest } = b
      return moveTo === undefined ? rest : { ...rest, parent: moveTo }
    })
  const layout = view.layout
    ? Object.fromEntries(Object.entries(view.layout).filter(([id]) => id !== key))
    : undefined
  return {
    ...view,
    elements,
    ...(boundaries ? { boundaries } : {}),
    relations: view.relations.filter((r) => !touches(r)),
    ...(layout ? { layout } : {}),
  }
}

function removeFromSequence(source: SequenceDiagram, key: string): SequenceDiagram {
  if (!drawsKey(source, key)) return source
  if (namedInSteps(source.steps).has(key)) throw new ModelRemoveError('participant_in_use', key)
  const view = structuredClone(source)
  return { ...view, participants: view.participants.filter((p) => p.id !== key) }
}

/**
 * The view without the element (`key`, `kind`), where the model links it (`linkedKeys`): a C4
 * element of that id and kind, or a system or container boundary of that id and kind (the
 * children of a boundary move to its parent boundary, or out of any), with every relation from or
 * to it and its layout entry; a sequence participant of that id, whatever its kind. A C4 box of
 * that id but another kind is not the element and stays, with its relations. Throws a
 * `ModelRemoveError` (`participant_in_use`) when a step of the sequence still names the
 * participant: removing the steps would change the scenario, which only its author can do. The
 * view comes back unchanged (the same object) when it does not link the element, and for kinds
 * other than C4 and sequence; otherwise as a copy sharing nothing with the input.
 */
function removeElementFromView(view: UmlSpec, element: RemovedElement): UmlSpec {
  if (view.kind === 'c4') return removeFromC4(view, element)
  if (view.kind === 'sequence') return removeFromSequence(view, element.key)
  return view
}

/**
 * A relation of the model as the views draw it: its ends' keys and its label, plus the kind of
 * each end in the model, since a view links an end only where it draws it with that kind.
 */
type LinkedRelationRef = ModelRelationRef & {
  fromKind: ModelElementKind
  toKind: ModelElementKind
}

/**
 * Whether the view links both ends of `ref` (`linkedKeys`): a box of each end's key and kind. A
 * relation drawn between boxes of the same ids but another kind is not the model's relation.
 */
function linksEnds(view: C4Diagram, ref: LinkedRelationRef): boolean {
  const linked = linkedKeys(view, {
    elements: [
      { key: ref.fromKey, kind: ref.fromKind },
      { key: ref.toKey, kind: ref.toKind },
    ],
  })
  return linked.has(ref.fromKey) && linked.has(ref.toKey)
}

/** Whether a C4 relation of a view is drawn as `ref` (no label is the empty label). */
const isRelation = (r: C4Relation, ref: ModelRelationRef) =>
  r.from === ref.fromKey && r.to === ref.toKey && (r.label ?? '') === ref.label

/** Whether the C4 view draws the model's relation `ref`: both ends linked, and a relation as `ref`. */
const drawsRelation = (view: C4Diagram, ref: LinkedRelationRef) =>
  view.relations.some((r) => isRelation(r, ref)) && linksEnds(view, ref)

/**
 * The view without the relation `ref` (its ends and label, an absent label being the empty one):
 * every C4 relation drawn with those ends and that label, when the view links both ends (a box of
 * each end's key and kind). Unchanged (the same object) when the view draws none, when an end is
 * drawn as another kind (that relation is not the model's), and for every other kind (a sequence
 * message is not a relation of the model).
 */
function removeRelationFromView(view: UmlSpec, ref: LinkedRelationRef): UmlSpec {
  if (view.kind !== 'c4' || !drawsRelation(view, ref)) return view
  const copy = structuredClone(view)
  return { ...copy, relations: copy.relations.filter((r) => !isRelation(r, ref)) }
}

/**
 * The view with the relation `ref` drawn under its new `label` (`''` removes the label): its
 * technology and direction stay. When the view already draws a relation with the same ends and
 * the new label, the relabelled one is dropped instead of drawn twice. Unchanged (the same object)
 * when the view draws no such relation, links an end as another kind, or the label is the same,
 * and for every other kind.
 */
function relabelRelationInView(view: UmlSpec, ref: LinkedRelationRef, label: string): UmlSpec {
  if (view.kind !== 'c4' || label === ref.label) return view
  if (!drawsRelation(view, ref)) return view
  const target: ModelRelationRef = { ...ref, label }
  const copy = structuredClone(view)
  if (copy.relations.some((r) => isRelation(r, target)))
    return { ...copy, relations: copy.relations.filter((r) => !isRelation(r, ref)) }
  return {
    ...copy,
    relations: copy.relations.map((r) => {
      if (!isRelation(r, ref)) return r
      const { label: _old, ...rest } = r
      return label === '' ? rest : { ...rest, label }
    }),
  }
}

export {
  drawsKey,
  type LinkedRelationRef,
  MODEL_REMOVE_ERROR_CODES,
  ModelRemoveError,
  type ModelRemoveErrorCode,
  relabelRelationInView,
  removeElementFromView,
  removeRelationFromView,
}
