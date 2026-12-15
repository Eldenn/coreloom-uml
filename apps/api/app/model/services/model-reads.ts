import { impliedRelations, MODEL_ELEMENT_KIND_LIST } from '@coreloom-uml/uml'
import type ModelElement from '#app/model/models/model-element'
import { elementSheet } from '#app/model/services/element-sheet'
import { compareText } from '#app/model/services/model-context'
import { readProjectModel } from '#app/model/services/model-rows'
import { modelFromRows } from '#app/model/services/model-writes'
import type Project from '#app/projects/models/project'
import type User from '#app/users/models/user'

/*
 * What an agent reads of a project's architecture model: the MCP tools `get_model` and
 * `get_element` and the assistant's `read_model`. Compact (keys, not ids; no empty field) and
 * bounded by the caller; the implied relations (`impliedRelations`) are marked, never stored. The
 * caller has checked that the project is the user's and that `architecture-model` is on.
 */

/** An element of the compact tree, with what it holds. */
export type CompactElement = {
  key: string
  kind: string
  label: string
  technology?: string
  status: string
  external?: true
  children?: CompactElement[]
}

export type CompactRelation = { from: string; to: string; label: string; implied?: true }

export type CompactModel = {
  modelRevision: number | null
  elements: CompactElement[]
  relations: CompactRelation[]
  /**
   * What the bound left out: the elements of the scope not answered, and every relation of the
   * scope not answered (one touching an element left out included). Read them with `under`, or
   * element by element.
   */
  leftOut: { elements: number; relations: number }
}

const kindRank = (kind: string) => {
  const rank = (MODEL_ELEMENT_KIND_LIST as readonly string[]).indexOf(kind)
  return rank === -1 ? MODEL_ELEMENT_KIND_LIST.length : rank
}
const treeOrder = (a: ModelElement, b: ModelElement) =>
  kindRank(a.kind) - kindRank(b.kind) || compareText(a.key, b.key)

function compactElement(element: ModelElement): CompactElement {
  return {
    key: element.key,
    kind: element.kind,
    label: element.label,
    ...(element.technology ? { technology: element.technology } : {}),
    status: element.status,
    ...(element.external ? { external: true as const } : {}),
  }
}

/**
 * The project's model as a tree (people and systems first, each element with what it holds),
 * read breadth first up to `max` elements, then its relations between the elements kept (stored
 * ones first, then the implied ones, marked), up to `max` too. With `under`, only that element and
 * what it holds; null when no element has that key.
 */
export async function compactModel(
  projectId: number,
  { under, max }: { under?: string; max: number },
): Promise<CompactModel | null> {
  const { elements, relations } = await readProjectModel(projectId)
  const byId = new Map(elements.map((element) => [element.id, element]))
  const childrenOf = new Map<number | null, ModelElement[]>()
  for (const element of [...elements].sort(treeOrder)) {
    // A parent that is not in the model leaves its child at the top.
    const parent = element.parentId !== null && byId.has(element.parentId) ? element.parentId : null
    childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), element])
  }
  let roots = childrenOf.get(null) ?? []
  if (under !== undefined) {
    const root = elements.find((element) => element.key === under)
    if (!root) return null
    roots = [root]
  }

  // Breadth first, so a bound keeps the systems before the components.
  const kept = new Map<number, CompactElement>()
  const reachable: ModelElement[] = []
  const queue = [...roots]
  const seen = new Set<number>()
  while (queue.length > 0) {
    const element = queue.shift() as ModelElement
    if (seen.has(element.id)) continue
    seen.add(element.id)
    reachable.push(element)
    if (kept.size < max) kept.set(element.id, compactElement(element))
    queue.push(...(childrenOf.get(element.id) ?? []))
  }
  for (const element of reachable) {
    const node = kept.get(element.id)
    const parent = element.parentId === null ? undefined : kept.get(element.parentId)
    if (node && parent && !roots.includes(element))
      parent.children = [...(parent.children ?? []), node]
  }

  const keys = new Set([...kept.keys()].map((elementId) => byId.get(elementId)?.key))
  const scope = new Set(reachable.map((element) => element.key))
  const model = modelFromRows(elements, relations)
  const inScope = (relation: { fromKey: string; toKey: string }) =>
    scope.has(relation.fromKey) && scope.has(relation.toKey)
  const all: CompactRelation[] = [
    ...model.relations
      .filter(inScope)
      .map(({ fromKey, toKey, label }) => ({ from: fromKey, to: toKey, label }))
      .sort(
        (a, b) =>
          compareText(a.from, b.from) || compareText(a.to, b.to) || compareText(a.label, b.label),
      ),
    ...impliedRelations(model)
      .filter(inScope)
      .map(({ fromKey, toKey, label }) => ({
        from: fromKey,
        to: toKey,
        label,
        implied: true as const,
      })),
  ]
  // Those between the elements answered, up to `max`; every other one of the scope is counted.
  const answered = all.filter(({ from, to }) => keys.has(from) && keys.has(to)).slice(0, max)
  return {
    modelRevision: elements.length
      ? Math.max(...elements.map((element) => element.revision))
      : null,
    elements: roots.flatMap((root) => {
      const node = kept.get(root.id)
      return node ? [node] : []
    }),
    relations: answered,
    leftOut: { elements: reachable.length - kept.size, relations: all.length - answered.length },
  }
}

/**
 * One element of the project's model by its key: its attributes, its parent and children, its
 * relations both ways (the implied ones marked), the views of the project's linked architectures
 * that draw it (`appearances`, bounded like the sheet) and, with `design-records` for `user`, the
 * decisions that name it (through `reviewed`, as the sheet reads them). Null when no element has
 * that key.
 */
export async function elementByKey(project: Project, key: string, user: User) {
  const { elements, relations } = await readProjectModel(project.id)
  const element = elements.find((candidate) => candidate.key === key)
  if (!element) return null
  const sheet = await elementSheet(project, element.id, user)
  if (!sheet) return null
  const implied = impliedRelations(modelFromRows(elements, relations))
  const { description, shape, owner, tags, links } = sheet.element
  const other = (relation: (typeof sheet.outgoing)[number]) => ({
    label: relation.label,
    ...(relation.technology ? { technology: relation.technology } : {}),
    ...(relation.interaction ? { interaction: relation.interaction } : {}),
  })
  return {
    ...compactElement(element),
    ...(description ? { description } : {}),
    ...(shape ? { shape } : {}),
    ...(owner ? { owner } : {}),
    ...(tags.length ? { tags } : {}),
    ...(links.length ? { links } : {}),
    parent: sheet.parent?.key ?? null,
    children: sheet.children.map((child) => child.key),
    outgoing: [
      ...sheet.outgoing.map((relation) => ({ to: relation.other.key, ...other(relation) })),
      ...implied
        .filter((relation) => relation.fromKey === key)
        .map(({ toKey, label }) => ({ to: toKey, label, implied: true as const })),
    ],
    incoming: [
      ...sheet.incoming.map((relation) => ({ from: relation.other.key, ...other(relation) })),
      ...implied
        .filter((relation) => relation.toKey === key)
        .map(({ fromKey, label }) => ({ from: fromKey, label, implied: true as const })),
    ],
    views: sheet.appearances,
    viewCount: sheet.appearanceCount,
    ...(sheet.decisions ? { decisions: sheet.decisions } : {}),
  }
}
