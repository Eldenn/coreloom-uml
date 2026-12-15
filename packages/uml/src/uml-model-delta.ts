// What changed in an architecture model between two copies of it (a milestone and now): the
// elements added, removed, renamed and changed, and the relations added and removed. A key change
// can't be told from a removal and an addition by key alone, so the caller gives the key changes
// it logged. Pure and ordered by key: the same copies give the same delta.
import {
  type ArchitectureModel,
  compareRelations,
  compareText,
  type ModelElement,
  type ModelRelationRef,
  relationId,
  relationRef,
} from './uml-model.ts'
import { modelIndex } from './uml-model-views.ts'

/** A key change, as logged when it was made. */
interface ModelKeyRename {
  from: string
  to: string
}

interface ModelDeltaOptions {
  /**
   * The key changes made between the two copies, oldest first: `a → b` then `b → c` reads `a` as
   * renamed to `c`. A change whose old key isn't in `before`, or whose final key isn't in `after`,
   * says nothing.
   */
  renames?: readonly ModelKeyRename[]
}

/** The attributes of an element the delta compares, in the order it lists them. */
const MODEL_ELEMENT_ATTRIBUTES = [
  'kind',
  'parentKey',
  'label',
  'description',
  'technology',
  'external',
  'shape',
  'status',
  'owner',
  'tags',
  'links',
] as const

type ModelElementAttribute = (typeof MODEL_ELEMENT_ATTRIBUTES)[number]

interface ModelElementDelta {
  key: string
  /** The attributes that differ, in `MODEL_ELEMENT_ATTRIBUTES` order. */
  attributes: ModelElementAttribute[]
}

interface ModelRenamedElement {
  from: string
  to: string
  /** The attributes that differ besides the key (a parent renamed alongside doesn't count). */
  attributes: ModelElementAttribute[]
}

interface ModelDelta {
  addedElements: ModelElement[]
  removedElements: ModelElement[]
  renamedElements: ModelRenamedElement[]
  /** Elements of the same key whose attributes differ. */
  changedElements: ModelElementDelta[]
  /** Relations of `after` that `before` didn't have, keys renamed taken into account. */
  addedRelations: ModelRelationRef[]
  /** Relations of `before`, as they were, that `after` no longer has. */
  removedRelations: ModelRelationRef[]
}

/** An attribute as compared: no text is an empty text, a box is the default shape, lists are sets. */
function comparable(
  element: ModelElement,
  attribute: ModelElementAttribute,
  rename: (key: string) => string,
): string {
  switch (attribute) {
    case 'parentKey':
      return element.parentKey === undefined ? '' : rename(element.parentKey)
    case 'external':
      return String(element.external === true)
    case 'shape':
      return element.shape ?? 'box'
    case 'tags':
      return JSON.stringify([...element.tags].sort(compareText))
    case 'links':
      return JSON.stringify(
        element.links.map((l) => JSON.stringify([l.label ?? '', l.url])).sort(compareText),
      )
    default:
      return element[attribute] ?? ''
  }
}

function changedAttributes(
  before: ModelElement,
  after: ModelElement,
  rename: (key: string) => string,
): ModelElementAttribute[] {
  return MODEL_ELEMENT_ATTRIBUTES.filter(
    (a) => comparable(before, a, rename) !== comparable(after, a, rename),
  )
}

/** Each key of `before` that the log renames to a key of `after`, the first by key claiming it. */
function renamedKeys(
  before: ReadonlyMap<string, ModelElement>,
  after: ReadonlyMap<string, ModelElement>,
  renames: readonly ModelKeyRename[],
): Map<string, string> {
  const out = new Map<string, string>()
  const claimed = new Set<string>()
  for (const key of [...before.keys()].sort(compareText)) {
    let final = key
    for (const r of renames) if (r.from === final) final = r.to
    if (final === key || !after.has(final) || claimed.has(final)) continue
    out.set(key, final)
    claimed.add(final)
  }
  return out
}

const byKey = (a: ModelElement, b: ModelElement) => compareText(a.key, b.key)

/**
 * The changes from `before` to `after`. Elements are matched by key, and through
 * `options.renames` for a key that changed: a renamed element is listed once, with the attributes
 * that changed besides its key, and its relations are matched under their new keys. An element is
 * otherwise added, removed or changed (with the attributes that differ: an empty text is no text,
 * a box the default shape, tags and links compared as sets). Relations are added or removed by
 * `(fromKey, toKey, label)`; a relation's technology or interaction is not compared. Every list is
 * sorted by key or by relation, and duplicate keys or relations count once (the first).
 */
function modelDelta(
  before: ArchitectureModel,
  after: ArchitectureModel,
  options: ModelDeltaOptions = {},
): ModelDelta {
  const old = modelIndex(before)
  const now = modelIndex(after)
  const renamed = renamedKeys(old, now, options.renames ?? [])
  const rename = (key: string) => renamed.get(key) ?? key
  const claimed = new Set(renamed.values())
  const delta: ModelDelta = {
    addedElements: [],
    removedElements: [],
    renamedElements: [],
    changedElements: [],
    addedRelations: [],
    removedRelations: [],
  }
  const matched = new Set<string>()
  for (const element of [...old.values()].sort(byKey)) {
    const to = renamed.get(element.key)
    const next = to !== undefined ? now.get(to) : undefined
    if (to !== undefined && next) {
      const attributes = changedAttributes(element, next, rename)
      delta.renamedElements.push({ from: element.key, to, attributes })
      matched.add(to)
      continue
    }
    const same = claimed.has(element.key) ? undefined : now.get(element.key)
    if (!same) {
      delta.removedElements.push(element)
      continue
    }
    matched.add(same.key)
    const attributes = changedAttributes(element, same, rename)
    if (attributes.length) delta.changedElements.push({ key: element.key, attributes })
  }
  delta.addedElements = [...now.values()].filter((e) => !matched.has(e.key)).sort(byKey)
  const oldRelations = new Map<string, ModelRelationRef>()
  for (const r of before.relations) {
    const id = relationId({ fromKey: rename(r.fromKey), toKey: rename(r.toKey), label: r.label })
    if (!oldRelations.has(id)) oldRelations.set(id, relationRef(r))
  }
  const newRelations = new Map<string, ModelRelationRef>()
  for (const r of after.relations)
    if (!newRelations.has(relationId(r))) newRelations.set(relationId(r), relationRef(r))
  delta.addedRelations = [...newRelations]
    .filter(([id]) => !oldRelations.has(id))
    .map(([, r]) => r)
    .sort(compareRelations)
  delta.removedRelations = [...oldRelations]
    .filter(([id]) => !newRelations.has(id))
    .map(([, r]) => r)
    .sort(compareRelations)
  return delta
}

export {
  MODEL_ELEMENT_ATTRIBUTES,
  type ModelDelta,
  type ModelDeltaOptions,
  type ModelElementAttribute,
  type ModelElementDelta,
  type ModelKeyRename,
  type ModelRenamedElement,
  modelDelta,
}
