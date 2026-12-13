// Relations the model implies without storing them: a relation between two elements also holds
// between the boxes they sit in, so a context view can show that two systems talk because two of
// their containers do.
import {
  type ArchitectureModel,
  compareRelations,
  type ModelElement,
  type ModelRelationRef,
  relationId,
  relationRef,
} from './uml-model.ts'

/** A relation the model implies, with the stored relations it comes from. */
interface ImpliedRelation extends ModelRelationRef {
  sources: ModelRelationRef[]
}

/** The element and its ancestors, nearest first (a cycle stops the walk). */
function lineage(key: string, byKey: ReadonlyMap<string, ModelElement>): ModelElement[] {
  const out: ModelElement[] = []
  const seen = new Set<string>()
  let current = byKey.get(key)
  while (current && !seen.has(current.key)) {
    out.push(current)
    seen.add(current.key)
    current = current.parentKey === undefined ? undefined : byKey.get(current.parentKey)
  }
  return out
}

/**
 * The pairs a stored relation implies, between the ends' lineages: boxes of the same kind
 * (container to container, system to system), and an end without a parent (a person, a system)
 * with each ancestor of the other end. Never a box with its own ancestor, nor the stored pair.
 */
function impliedPairs(from: ModelElement[], to: ModelElement[]): [string, string][] {
  const pairs: [string, string][] = []
  const fromKeys = new Set(from.map((e) => e.key))
  const toKeys = new Set(to.map((e) => e.key))
  const add = (a: ModelElement, b: ModelElement) => {
    if (a === from[0] && b === to[0]) return
    if (toKeys.has(a.key) || fromKeys.has(b.key)) return
    if (!pairs.some(([x, y]) => x === a.key && y === b.key)) pairs.push([a.key, b.key])
  }
  for (const a of from) for (const b of to) if (a.kind === b.kind) add(a, b)
  const [fromSelf, toSelf] = [from[0], to[0]]
  if (fromSelf && from.length === 1) for (const b of to.slice(1)) add(fromSelf, b)
  if (toSelf && to.length === 1) for (const a of from.slice(1)) add(a, toSelf)
  return pairs
}

/**
 * Every relation the stored ones imply between their ends' ancestors: two containers of different
 * systems imply a relation between the systems; two components of different containers, between
 * the containers (and the systems when they differ); a person or a system using an inner box uses
 * its ancestors. Each keeps the stored relation's label, lists the stored relations it comes from,
 * appears once per `(fromKey, toKey, label)`, and is never one that is already stored. Sorted by
 * `(fromKey, toKey, label)`, sources too, so the output never follows the order of the rows.
 */
function impliedRelations(model: ArchitectureModel): ImpliedRelation[] {
  const byKey = new Map<string, ModelElement>()
  for (const e of model.elements) if (!byKey.has(e.key)) byKey.set(e.key, e)
  const stored = new Set(model.relations.map(relationId))
  const implied = new Map<string, ImpliedRelation>()
  for (const relation of model.relations) {
    const from = lineage(relation.fromKey, byKey)
    const to = lineage(relation.toKey, byKey)
    for (const [fromKey, toKey] of impliedPairs(from, to)) {
      const ref = { fromKey, toKey, label: relation.label }
      const id = relationId(ref)
      if (stored.has(id)) continue
      const source = relationRef(relation)
      const known = implied.get(id)
      if (!known) implied.set(id, { ...ref, sources: [source] })
      else if (!known.sources.some((s) => relationId(s) === relationId(source)))
        known.sources.push(source)
    }
  }
  const out = [...implied.values()]
  for (const r of out) r.sources.sort(compareRelations)
  return out.sort(compareRelations)
}

export { type ImpliedRelation, impliedRelations }
