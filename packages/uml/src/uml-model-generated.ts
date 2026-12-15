// Views generated from the architecture model rather than drawn: a system's context and its
// containers, computed on read and never stored. Pure: the same model gives the same view, with
// the model's keys as ids and no positions (the web lays it out).
import type { C4Diagram, C4Element, C4Level, C4Relation } from './uml.ts'
import {
  type ArchitectureModel,
  compareRelations,
  compareText,
  type ModelElement,
  type ModelRelationRef,
  relationId,
} from './uml-model.ts'
import { impliedRelations } from './uml-model-implied.ts'
import { modelIndex } from './uml-model-views.ts'

interface GeneratedViewOptions {
  /** `context`: the system among its neighbours; `container`: its containers and what they call. */
  kind: 'context' | 'container'
  /** The key of a system of the model. */
  system: string
}

interface Edge extends ModelRelationRef {
  technology?: string
}

function c4Element(element: ModelElement, boundary?: string): C4Element {
  const { key, kind, label, description, technology, external, shape } = element
  return {
    id: key,
    kind,
    label,
    ...(description ? { description } : {}),
    ...(technology ? { technology } : {}),
    ...(external ? { external: true } : {}),
    ...(shape ? { shape } : {}),
    ...(boundary !== undefined ? { boundary } : {}),
  }
}

function c4Relation(edge: Edge): C4Relation {
  return {
    from: edge.fromKey,
    to: edge.toKey,
    ...(edge.label ? { label: edge.label } : {}),
    ...(edge.technology ? { technology: edge.technology } : {}),
  }
}

/** Edges by `(fromKey, toKey, label)`, the first of each kept, sorted. */
function distinct(edges: readonly Edge[]): Edge[] {
  const out = new Map<string, Edge>()
  for (const edge of edges) if (!out.has(relationId(edge))) out.set(relationId(edge), edge)
  return [...out.values()].sort(compareRelations)
}

const byKey = (a: C4Element, b: C4Element) => compareText(a.id, b.id)

/** The element and its ancestors, nearest first (a cycle stops the walk). */
function lineage(key: string, elements: ReadonlyMap<string, ModelElement>): ModelElement[] {
  const out: ModelElement[] = []
  const seen = new Set<string>()
  let current = elements.get(key)
  while (current && !seen.has(current.key)) {
    out.push(current)
    seen.add(current.key)
    current = current.parentKey === undefined ? undefined : elements.get(current.parentKey)
  }
  return out
}

function contextView(
  model: ArchitectureModel,
  system: ModelElement,
  elements: ReadonlyMap<string, ModelElement>,
): C4Diagram {
  const isNeighbour = (key: string) => {
    const kind = elements.get(key)?.kind
    return key !== system.key && (kind === 'person' || kind === 'system')
  }
  const edges = distinct(
    [...model.relations, ...impliedRelations(model)]
      .map(
        ({ fromKey, toKey, label, technology }: Edge): Edge => ({
          fromKey,
          toKey,
          label,
          ...(technology ? { technology } : {}),
        }),
      )
      .filter(
        (e) =>
          (e.fromKey === system.key && isNeighbour(e.toKey)) ||
          (e.toKey === system.key && isNeighbour(e.fromKey)),
      ),
  )
  const keys = new Set([system.key, ...edges.flatMap((e) => [e.fromKey, e.toKey])])
  return {
    kind: 'c4',
    level: 'context',
    title: `System context: ${system.label}`,
    elements: [...keys]
      .flatMap((key) => {
        const element = elements.get(key)
        return element ? [c4Element(element)] : []
      })
      .sort(byKey),
    relations: edges.map(c4Relation),
  }
}

function containerView(
  model: ArchitectureModel,
  system: ModelElement,
  elements: ReadonlyMap<string, ModelElement>,
): C4Diagram {
  const inside = new Set(
    [...elements.values()]
      .filter((e) => e.kind === 'container' && e.parentKey === system.key)
      .map((e) => e.key),
  )
  /**
   * Where an end is drawn: its container when it sits in the system, the outermost box around it
   * otherwise (its system, when it has one); nowhere for the system itself.
   */
  const drawnAs = (key: string): string | undefined => {
    const boxes = lineage(key, elements)
    const at = boxes.findIndex((e) => e.key === system.key)
    if (at === 0) return undefined
    if (at > 0) {
      const child = boxes[at - 1]?.key
      return child !== undefined && inside.has(child) ? child : undefined
    }
    return boxes.at(-1)?.key
  }
  const edges: Edge[] = []
  for (const r of model.relations) {
    const fromKey = drawnAs(r.fromKey)
    const toKey = drawnAs(r.toKey)
    if (fromKey === undefined || toKey === undefined || fromKey === toKey) continue
    if (!inside.has(fromKey) && !inside.has(toKey)) continue
    const unchanged = fromKey === r.fromKey && toKey === r.toKey
    edges.push({
      fromKey,
      toKey,
      label: r.label,
      ...(unchanged && r.technology ? { technology: r.technology } : {}),
    })
  }
  // A stored relation drawn as it is comes before a lifted one, so its technology is kept.
  edges.sort((a, b) => Number(b.technology !== undefined) - Number(a.technology !== undefined))
  const relations = distinct(edges)
  const keys = new Set([...inside, ...relations.flatMap((e) => [e.fromKey, e.toKey])])
  return {
    kind: 'c4',
    level: 'container',
    title: `Containers: ${system.label}`,
    elements: [...keys]
      .flatMap((key) => {
        const element = elements.get(key)
        return element ? [c4Element(element, inside.has(key) ? system.key : undefined)] : []
      })
      .sort(byKey),
    boundaries: [{ id: system.key, label: system.label, kind: 'system' }],
    relations: relations.map(c4Relation),
  }
}

/**
 * A view of one system computed from the model, `null` when `system` is not the key of a system.
 *
 * - `context`: the system and every person or system it has a relation with, stored or implied
 *   (`impliedRelations`: two containers of different systems make their systems talk; a person
 *   using a container uses its system), with those relations only. Nothing else.
 * - `container`: a `system` boundary holding the system's containers, the stored relations between
 *   them and with what they talk to outside: an outside element is drawn as its outermost box (a
 *   container of another system as that system), and a component inside the system as its
 *   container. A relation drawn between other boxes than its own ends loses its technology. A
 *   relation stored at system level with the system itself as an end (`shop → pay`) does not
 *   appear: the system is the boundary here, not a box (as in C4); store it between containers to
 *   see it.
 *
 * Ids are the model's keys and attributes the model's; elements are sorted by key, relations by
 * `(fromKey, toKey, label)`, and there is no `layout`: the same model gives the same view, which
 * `validateDiagram` accepts.
 */
function generatedView(model: ArchitectureModel, options: GeneratedViewOptions): C4Diagram | null {
  const elements = modelIndex(model)
  const system = elements.get(options.system)
  if (system?.kind !== 'system') return null
  return options.kind === 'context'
    ? contextView(model, system, elements)
    : containerView(model, system, elements)
}

/** The C4 level that draws what is inside an element, for a drill-down; `null` below that. */
function lowerLevelOf(element: Pick<ModelElement, 'kind'>): C4Level | null {
  if (element.kind === 'system') return 'container'
  if (element.kind === 'container') return 'component'
  return null
}

export { type GeneratedViewOptions, generatedView, lowerLevelOf }
