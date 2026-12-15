// The architecture model's signals: what is allowed but worth a look in a design review (an
// element no view draws, a container without technology, a deprecated element still called).
// Unlike `checkModel`'s problems, a signal never blocks anything. Pure: the views an element or a
// relation appears in are given by the caller, read with `viewAppearances` or from an index.
import type { UmlSpec } from './uml.ts'
import {
  type ArchitectureModel,
  compareRelations,
  compareText,
  describeRelation,
  type ModelElement,
  type ModelRelationRef,
  relationId,
  relationRef,
} from './uml-model.ts'
import { c4Nodes, linkedElement, modelIndex } from './uml-model-views.ts'

const MODEL_SIGNAL_CODES = [
  /** An element no view draws. */
  'element_in_no_view',
  /** A container that doesn't say what it runs on. */
  'container_without_technology',
  /** A container without a system (allowed, see D15). */
  'container_without_system',
  /** A component without a container. */
  'component_without_container',
  /** A relation that doesn't say what it does. */
  'relation_without_label',
  /** A stored relation no view draws (a view whose label changed keeps the old one, see D16). */
  'relation_in_no_view',
  /** A relation from a `current` element to a `deprecated` one. */
  'deprecated_still_called',
] as const

type ModelSignalCode = (typeof MODEL_SIGNAL_CODES)[number]

interface ModelSignal {
  code: ModelSignalCode
  message: string
  /** The elements it is about: the element, a relation's ends, or the deprecated one then its caller. */
  keys: string[]
  /** The relation it is about. */
  relation?: ModelRelationRef
}

/** What the project's views draw of the model. */
interface ModelAppearances {
  /** The keys of the elements at least one view draws. */
  elementKeys: ReadonlySet<string>
  /** The stored relations at least one view draws, by their identity. */
  relations: readonly ModelRelationRef[]
}

/**
 * What the given views draw of the model, as `modelSignals` reads it: a C4 box or a system or
 * container frame whose id is the key of a model element of the same kind, a sequence participant
 * whose id is a key, and a C4 relation between two such boxes that the model stores. A view drawing
 * a box as another kind than the model's doesn't draw that element. Sorted by key.
 */
function viewAppearances(model: ArchitectureModel, views: readonly UmlSpec[]): ModelAppearances {
  const byKey = modelIndex(model)
  const stored = new Map(model.relations.map((r) => [relationId(r), relationRef(r)]))
  const keys = new Set<string>()
  const relations = new Map<string, ModelRelationRef>()
  for (const view of views) {
    if (view.kind === 'sequence') {
      for (const p of view.participants) if (byKey.has(p.id)) keys.add(p.id)
      continue
    }
    if (view.kind !== 'c4') continue
    const linked = new Set<string>()
    for (const node of c4Nodes(view).values())
      if (linkedElement(byKey, node.id, node.kind)) linked.add(node.id)
    for (const key of linked) keys.add(key)
    for (const r of view.relations) {
      if (!linked.has(r.from) || !linked.has(r.to)) continue
      const id = relationId({ fromKey: r.from, toKey: r.to, label: r.label ?? '' })
      const relation = stored.get(id)
      if (relation) relations.set(id, relation)
    }
  }
  return {
    elementKeys: new Set([...keys].sort(compareText)),
    relations: [...relations.values()].sort(compareRelations),
  }
}

const blank = (text: string | undefined) => !text?.trim()

function elementSignals(element: ModelElement, appearances: ModelAppearances): ModelSignal[] {
  const out: ModelSignal[] = []
  const keys = [element.key]
  if (!appearances.elementKeys.has(element.key))
    out.push({
      code: 'element_in_no_view',
      message: `${element.key} is drawn in no view.`,
      keys,
    })
  if (element.kind === 'container' && blank(element.technology))
    out.push({
      code: 'container_without_technology',
      message: `Container ${element.key} has no technology.`,
      keys,
    })
  if (element.kind === 'container' && element.parentKey === undefined)
    out.push({
      code: 'container_without_system',
      message: `Container ${element.key} belongs to no system.`,
      keys,
    })
  if (element.kind === 'component' && element.parentKey === undefined)
    out.push({
      code: 'component_without_container',
      message: `Component ${element.key} belongs to no container.`,
      keys,
    })
  return out
}

function relationSignals(
  relation: ModelRelationRef,
  byKey: ReadonlyMap<string, ModelElement>,
  drawn: ReadonlySet<string>,
): ModelSignal[] {
  const out: ModelSignal[] = []
  const ref = relationRef(relation)
  const keys = [ref.fromKey, ref.toKey]
  const what = `Relation ${describeRelation(ref)}`
  if (blank(ref.label))
    out.push({
      code: 'relation_without_label',
      message: `${what} has no label.`,
      keys,
      relation: ref,
    })
  if (!drawn.has(relationId(ref)))
    out.push({
      code: 'relation_in_no_view',
      message: `${what} is drawn in no view.`,
      keys,
      relation: ref,
    })
  const from = byKey.get(ref.fromKey)
  const to = byKey.get(ref.toKey)
  if (from?.status === 'current' && to?.status === 'deprecated')
    out.push({
      code: 'deprecated_still_called',
      message: `${to.key} is deprecated but ${from.key}, which is current, still calls it (${what}).`,
      keys: [to.key, from.key],
      relation: ref,
    })
  return out
}

const codeOrder = (code: ModelSignalCode) => MODEL_SIGNAL_CODES.indexOf(code)

function compareSignals(a: ModelSignal, b: ModelSignal): number {
  const byRelation = a.relation && b.relation ? compareRelations(a.relation, b.relation) : 0
  return (
    codeOrder(a.code) - codeOrder(b.code) ||
    compareText(a.keys.join('\u0000'), b.keys.join('\u0000')) ||
    byRelation
  )
}

/**
 * The model's signals, given what the views draw (`viewAppearances`, or the appearance index):
 * an element in no view, a container without technology or without a system, a component without
 * a container, a relation without a label or in no view, and a `deprecated` element called by a
 * `current` one through a stored relation. Each carries a stable `code`, the keys it is about and
 * an English message. Sorted by code (in `MODEL_SIGNAL_CODES` order), then keys, then relation:
 * the same model in any order gives the same list. Duplicate keys and relations count once (the
 * first), as `checkModel` reports them.
 */
function modelSignals(model: ArchitectureModel, appearances: ModelAppearances): ModelSignal[] {
  const byKey = modelIndex(model)
  const drawn = new Set(appearances.relations.map(relationId))
  const out: ModelSignal[] = []
  for (const element of byKey.values()) out.push(...elementSignals(element, appearances))
  const seen = new Set<string>()
  for (const relation of model.relations) {
    const id = relationId(relation)
    if (seen.has(id)) continue
    seen.add(id)
    out.push(...relationSignals(relation, byKey, drawn))
  }
  return out.sort(compareSignals)
}

export {
  MODEL_SIGNAL_CODES,
  type ModelAppearances,
  type ModelSignal,
  type ModelSignalCode,
  modelSignals,
  viewAppearances,
}
