import { describe, expect, it } from 'vitest'
import { type ArchitectureModel, impliedRelations, type ModelElement } from './index.ts'

const element = (key: string, kind: ModelElement['kind'], parentKey?: string): ModelElement => ({
  key,
  kind,
  label: key,
  status: 'current',
  tags: [],
  links: [],
  ...(parentKey ? { parentKey } : {}),
})

const ELEMENTS: ModelElement[] = [
  element('customer', 'person'),
  element('shop', 'system'),
  element('api', 'container', 'shop'),
  element('db', 'container', 'shop'),
  element('orders', 'component', 'api'),
  element('repo', 'component', 'db'),
  element('payments', 'system'),
  element('gateway', 'container', 'payments'),
  element('charges', 'component', 'gateway'),
]

const model = (relations: ArchitectureModel['relations']): ArchitectureModel => ({
  elements: ELEMENTS,
  relations,
})

const pairs = (m: ArchitectureModel) => impliedRelations(m).map((r) => `${r.fromKey}->${r.toKey}`)

describe('impliedRelations', () => {
  it('implies a relation between two systems from two of their containers', () => {
    const calls = { fromKey: 'api', toKey: 'gateway', label: 'Charges' }
    expect(impliedRelations(model([calls]))).toEqual([
      { fromKey: 'shop', toKey: 'payments', label: 'Charges', sources: [calls] },
    ])
  })

  it('implies nothing between two containers of the same system', () => {
    expect(impliedRelations(model([{ fromKey: 'api', toKey: 'db', label: 'Reads' }]))).toEqual([])
    expect(impliedRelations(model([{ fromKey: 'orders', toKey: 'api', label: 'Up' }]))).toEqual([])
  })

  it('implies the containers and the systems of nested components', () => {
    expect(pairs(model([{ fromKey: 'orders', toKey: 'repo', label: 'Reads' }]))).toEqual([
      'api->db',
    ])
    expect(pairs(model([{ fromKey: 'orders', toKey: 'charges', label: 'Pays' }]))).toEqual([
      'api->gateway',
      'shop->payments',
    ])
  })

  it('lifts the other end for a person or a system using an inner box', () => {
    expect(pairs(model([{ fromKey: 'customer', toKey: 'orders', label: 'Uses' }]))).toEqual([
      'customer->api',
      'customer->shop',
    ])
  })

  it('deduplicates by ends and label, keeps every source and skips stored relations', () => {
    const a = { fromKey: 'api', toKey: 'gateway', label: 'Charges' }
    const b = { fromKey: 'orders', toKey: 'charges', label: 'Charges' }
    const c = { fromKey: 'db', toKey: 'gateway', label: 'Audits' }
    expect(impliedRelations(model([a, b, c]))).toEqual([
      { fromKey: 'shop', toKey: 'payments', label: 'Audits', sources: [c] },
      { fromKey: 'shop', toKey: 'payments', label: 'Charges', sources: [a, b] },
    ])
    const stored = { fromKey: 'shop', toKey: 'payments', label: 'Charges' }
    expect(impliedRelations(model([a, b, stored]))).toEqual([])
  })

  it('gives the same output whatever the order of the rows', () => {
    const relations = [
      { fromKey: 'orders', toKey: 'charges', label: 'Pays' },
      { fromKey: 'customer', toKey: 'orders', label: 'Uses' },
      { fromKey: 'db', toKey: 'gateway', label: 'Pays' },
    ]
    const forward = impliedRelations(model(relations))
    const backward = impliedRelations({
      elements: [...ELEMENTS].reverse(),
      relations: [...relations].reverse(),
    })
    expect(backward).toEqual(forward)
    expect(forward.map((r) => `${r.fromKey}->${r.toKey}`)).toEqual([
      'api->gateway',
      'customer->api',
      'customer->shop',
      'shop->payments',
    ])
    expect(forward.at(-1)?.sources.map((s) => s.fromKey)).toEqual(['db', 'orders'])
  })
})
