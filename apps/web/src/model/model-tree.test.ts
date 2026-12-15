import { describe, expect, it } from 'vitest'

import {
  filtersActive,
  matchCount,
  modelTree,
  NO_FILTER,
  parentCandidates,
  type TreeElement,
} from '@/model/model-tree'

function element(id: number, overrides: Partial<TreeElement>): TreeElement {
  return {
    id,
    key: `e${String(id)}`,
    kind: 'system',
    parentId: null,
    label: `Element ${String(id)}`,
    description: null,
    technology: null,
    external: false,
    status: 'current',
    ...overrides,
  }
}

const shop = element(1, { key: 'shop', label: 'Shop' })
const api = element(2, {
  key: 'api',
  kind: 'container',
  parentId: 1,
  label: 'API',
  technology: 'AdonisJS',
})
const web = element(3, { key: 'web', kind: 'container', parentId: 1, label: 'Web app' })
const orders = element(4, { key: 'orders', kind: 'component', parentId: 2, label: 'Orders' })
const client = element(5, { key: 'client', kind: 'person', label: 'Client' })
const worker = element(6, { key: 'worker', kind: 'container', label: 'Worker', status: 'planned' })
const loose = element(7, { key: 'loose', kind: 'component', label: 'Loose', status: 'deprecated' })
const bank = element(8, { key: 'bank', label: 'Bank', external: true })
const all = [orders, web, api, shop, client, worker, loose, bank]

const ids = (items: { element: TreeElement; children: unknown[] }[]): unknown[] =>
  items.map((item) => item.element.key)

/** The item at `index`, failing the test when there is none. */
function at<T>(list: readonly T[], index: number): T {
  const item = list.at(index)
  if (item === undefined) throw new Error(`Nothing at ${String(index)}`)
  return item
}

describe('modelTree', () => {
  it('nests each element under its parent and groups the roots in order', () => {
    const tree = modelTree(all)
    expect(tree.map((section) => section.group)).toEqual([
      'peopleSystems',
      'containers',
      'components',
      'external',
    ])
    const [people, containers, components, external] = tree.map((section) => section.items)
    // People before systems; inside a system, its containers by label, then their components.
    expect(ids(people)).toEqual(['client', 'shop'])
    const shopItem = at(people, 1)
    expect(ids(shopItem.children)).toEqual(['api', 'web'])
    expect(ids(at(shopItem.children, 0).children)).toEqual(['orders'])
    expect(ids(containers)).toEqual(['worker'])
    expect(ids(components)).toEqual(['loose'])
    expect(ids(external)).toEqual(['bank'])
  })

  it('keeps the ancestors of a match, marked as not matching themselves', () => {
    const tree = modelTree(all, { ...NO_FILTER, search: 'orders' })
    expect(tree).toHaveLength(1)
    const shopItem = at(at(tree, 0).items, 0)
    expect(shopItem.element.key).toBe('shop')
    expect(shopItem.matches).toBe(false)
    expect(at(at(shopItem.children, 0).children, 0).matches).toBe(true)
    expect(matchCount(tree)).toBe(1)
  })

  it('searches the key, the technology and the label, without case or accents', () => {
    expect(matchCount(modelTree(all, { ...NO_FILTER, search: 'adonis' }))).toBe(1)
    expect(matchCount(modelTree(all, { ...NO_FILTER, search: 'WEB' }))).toBe(1)
    const accented = [element(9, { label: 'Système de paie' })]
    expect(matchCount(modelTree(accented, { ...NO_FILTER, search: 'systeme' }))).toBe(1)
  })

  it('filters by kind and by status', () => {
    expect(matchCount(modelTree(all, { ...NO_FILTER, kind: 'container' }))).toBe(3)
    expect(matchCount(modelTree(all, { ...NO_FILTER, status: 'planned' }))).toBe(1)
    expect(modelTree(all, { ...NO_FILTER, kind: 'person', status: 'deprecated' })).toEqual([])
  })

  it('puts an element whose parent is missing among the roots', () => {
    const orphan = element(10, { kind: 'container', parentId: 99, key: 'orphan' })
    expect(ids(modelTree([orphan])[0]?.items ?? [])).toEqual(['orphan'])
  })
})

describe('filtersActive', () => {
  it('tells a filter from none', () => {
    expect(filtersActive(NO_FILTER)).toBe(false)
    expect(filtersActive({ ...NO_FILTER, search: '  ' })).toBe(false)
    expect(filtersActive({ ...NO_FILTER, status: 'current' })).toBe(true)
  })
})

describe('parentCandidates', () => {
  it('offers the elements of the kinds allowed, never the element itself', () => {
    expect(parentCandidates(all, ['system']).map((e) => e.key)).toEqual(['bank', 'shop'])
    expect(parentCandidates(all, ['container'], 2).map((e) => e.key)).toEqual(['web', 'worker'])
    expect(parentCandidates(all, [])).toEqual([])
  })
})
