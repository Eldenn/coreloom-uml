// The Model tab's tree, computed in the browser from `GET /projects/:id/model`: each element under
// its parent (a container under its system, a component under its container), the roots in four
// groups (people and systems, then containers without a system, then components without a
// container, external elements apart), filtered by a search and by kind and status. Pure.
import {
  MODEL_ELEMENT_KIND_LIST,
  type ModelElementKind,
  type ModelElementStatus,
} from '@coreloom-uml/uml'

/** What the tree reads of an element. */
export interface TreeElement {
  id: number
  key: string
  kind: ModelElementKind
  parentId: number | null
  label: string
  description: string | null
  technology: string | null
  external: boolean
  status: ModelElementStatus
}

export interface ModelTreeFilters {
  search: string
  kind: ModelElementKind | 'all'
  status: ModelElementStatus | 'all'
}

export const NO_FILTER: ModelTreeFilters = { search: '', kind: 'all', status: 'all' }

/** The groups of root elements, in the order they are shown. */
export const MODEL_TREE_GROUPS = ['peopleSystems', 'containers', 'components', 'external'] as const
export type ModelTreeGroup = (typeof MODEL_TREE_GROUPS)[number]

export interface ModelTreeItem<E extends TreeElement> {
  element: E
  children: ModelTreeItem<E>[]
  /** Whether the element itself passes the filters (an ancestor kept for a match does not). */
  matches: boolean
}

export interface ModelTreeSection<E extends TreeElement> {
  group: ModelTreeGroup
  items: ModelTreeItem<E>[]
}

/** Lower case, without accents: `Système` and `systeme` match. */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
}

/** Whether an element passes the filters by itself. */
export function matchesFilters(element: TreeElement, filters: ModelTreeFilters): boolean {
  if (filters.kind !== 'all' && element.kind !== filters.kind) return false
  if (filters.status !== 'all' && element.status !== filters.status) return false
  const search = fold(filters.search.trim())
  if (search === '') return true
  return [element.label, element.key, element.technology ?? '', element.description ?? ''].some(
    (text) => fold(text).includes(search),
  )
}

export function filtersActive(filters: ModelTreeFilters): boolean {
  return filters.search.trim() !== '' || filters.kind !== 'all' || filters.status !== 'all'
}

function groupOf(element: TreeElement): ModelTreeGroup {
  if (element.external) return 'external'
  if (element.kind === 'container') return 'containers'
  if (element.kind === 'component') return 'components'
  return 'peopleSystems'
}

/** People before systems before containers before components, then by label, then by key. */
function compareElements(a: TreeElement, b: TreeElement): number {
  const byKind = MODEL_ELEMENT_KIND_LIST.indexOf(a.kind) - MODEL_ELEMENT_KIND_LIST.indexOf(b.kind)
  const byLabel = a.label.localeCompare(b.label, 'en', { sensitivity: 'base' })
  if (byKind !== 0 || byLabel !== 0) return byKind || byLabel
  if (a.key === b.key) return 0
  return a.key < b.key ? -1 : 1
}

/**
 * The tree of a model: only the groups that hold something, each element kept when it passes the
 * filters or when one of its descendants does (so a match is shown where it sits).
 */
export function modelTree<E extends TreeElement>(
  elements: readonly E[],
  filters: ModelTreeFilters = NO_FILTER,
): ModelTreeSection<E>[] {
  const ids = new Set(elements.map((e) => e.id))
  const childrenOf = new Map<number, E[]>()
  const roots: E[] = []
  for (const element of elements) {
    if (element.parentId === null || !ids.has(element.parentId) || element.parentId === element.id)
      roots.push(element)
    else childrenOf.set(element.parentId, [...(childrenOf.get(element.parentId) ?? []), element])
  }
  // The model refuses a cycle; `seen` keeps a stale copy from looping all the same.
  const seen = new Set<number>()
  const build = (element: E): ModelTreeItem<E> | null => {
    if (seen.has(element.id)) return null
    seen.add(element.id)
    const children = [...(childrenOf.get(element.id) ?? [])]
      .sort(compareElements)
      .flatMap((child) => build(child) ?? [])
    const matches = matchesFilters(element, filters)
    return matches || children.length > 0 ? { element, children, matches } : null
  }
  return MODEL_TREE_GROUPS.flatMap((group) => {
    const items = roots
      .filter((root) => groupOf(root) === group)
      .sort(compareElements)
      .flatMap((root) => build(root) ?? [])
    return items.length > 0 ? [{ group, items }] : []
  })
}

/** How many elements of the tree pass the filters. */
export function matchCount<E extends TreeElement>(
  sections: readonly ModelTreeSection<E>[],
): number {
  const count = (items: readonly ModelTreeItem<E>[]): number =>
    items.reduce((n, item) => n + (item.matches ? 1 : 0) + count(item.children), 0)
  return sections.reduce((n, section) => n + count(section.items), 0)
}

/** The parents an element of that kind may take (`MODEL_ELEMENT_KINDS`), never itself. */
export function parentCandidates<E extends TreeElement>(
  elements: readonly E[],
  parentKinds: readonly ModelElementKind[],
  self?: number,
): E[] {
  return elements.filter((e) => e.id !== self && parentKinds.includes(e.kind)).sort(compareElements)
}
