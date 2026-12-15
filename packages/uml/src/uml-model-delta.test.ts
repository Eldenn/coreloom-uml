import { describe, expect, it } from 'vitest'
import { type ArchitectureModel, type ModelElement, modelDelta } from './index.ts'

const element = (
  key: string,
  kind: ModelElement['kind'],
  extra: Partial<ModelElement> = {},
): ModelElement => ({ key, kind, label: key, status: 'current', tags: [], links: [], ...extra })

const BEFORE: ArchitectureModel = {
  elements: [
    element('shop', 'system'),
    element('api', 'container', { parentKey: 'shop', technology: 'Go' }),
    element('db', 'container', { parentKey: 'shop' }),
    element('mailer', 'system'),
  ],
  relations: [
    { fromKey: 'api', toKey: 'db', label: 'Reads' },
    { fromKey: 'api', toKey: 'mailer', label: 'Sends' },
  ],
}

const EMPTY_DELTA = {
  addedElements: [],
  removedElements: [],
  renamedElements: [],
  changedElements: [],
  addedRelations: [],
  removedRelations: [],
}

describe('modelDelta', () => {
  it('finds nothing between a model and itself', () => {
    expect(modelDelta(BEFORE, structuredClone(BEFORE))).toEqual(EMPTY_DELTA)
  })

  it('lists the elements added and removed, by key', () => {
    const after: ArchitectureModel = {
      elements: [
        ...BEFORE.elements.filter((e) => e.key !== 'mailer'),
        element('cache', 'container'),
      ],
      relations: [{ fromKey: 'api', toKey: 'db', label: 'Reads' }],
    }
    const delta = modelDelta(BEFORE, after)
    expect(delta.addedElements).toEqual([element('cache', 'container')])
    expect(delta.removedElements).toEqual([element('mailer', 'system')])
    expect(delta.removedRelations).toEqual([{ fromKey: 'api', toKey: 'mailer', label: 'Sends' }])
  })

  it('lists the attributes that changed, and none that only read differently', () => {
    const after: ArchitectureModel = {
      elements: BEFORE.elements.map((e) =>
        e.key === 'api'
          ? {
              ...e,
              label: 'API',
              technology: undefined,
              status: 'deprecated' as const,
              tags: ['x'],
            }
          : e.key === 'db'
            ? { ...e, shape: 'box' as const, external: false, description: '' }
            : e,
      ),
      relations: BEFORE.relations,
    }
    expect(modelDelta(BEFORE, after).changedElements).toEqual([
      { key: 'api', attributes: ['label', 'technology', 'status', 'tags'] },
    ])
  })

  it('compares tags and links as sets', () => {
    const links = [{ url: 'https://a.example' }, { label: 'Docs', url: 'https://b.example' }]
    const before = {
      elements: [element('a', 'system', { tags: ['x', 'y'], links })],
      relations: [],
    }
    const same = {
      elements: [element('a', 'system', { tags: ['y', 'x'], links: [...links].reverse() })],
      relations: [],
    }
    const other = {
      elements: [element('a', 'system', { tags: ['x'], links: [{ url: 'https://a.example' }] })],
      relations: [],
    }
    expect(modelDelta(before, same)).toEqual(EMPTY_DELTA)
    expect(modelDelta(before, other).changedElements).toEqual([
      { key: 'a', attributes: ['tags', 'links'] },
    ])
  })

  it('reads a key change as a removal and an addition without the log', () => {
    const after: ArchitectureModel = {
      elements: BEFORE.elements.map((e) => (e.key === 'api' ? { ...e, key: 'backend' } : e)),
      relations: [
        { fromKey: 'backend', toKey: 'db', label: 'Reads' },
        { fromKey: 'backend', toKey: 'mailer', label: 'Sends' },
      ],
    }
    const delta = modelDelta(BEFORE, after)
    expect(delta.addedElements.map((e) => e.key)).toEqual(['backend'])
    expect(delta.removedElements.map((e) => e.key)).toEqual(['api'])
    expect(delta.addedRelations).toHaveLength(2)
    expect(delta.renamedElements).toEqual([])
  })

  it('reports a logged key change as a rename, its relations and children unchanged', () => {
    const after: ArchitectureModel = {
      elements: BEFORE.elements.map((e) =>
        e.key === 'shop'
          ? { ...e, key: 'store', label: 'Store' }
          : e.parentKey === 'shop'
            ? { ...e, parentKey: 'store' }
            : e,
      ),
      relations: BEFORE.relations,
    }
    expect(modelDelta(BEFORE, after, { renames: [{ from: 'shop', to: 'store' }] })).toEqual({
      ...EMPTY_DELTA,
      renamedElements: [{ from: 'shop', to: 'store', attributes: ['label'] }],
    })
    const relationsRenamed: ArchitectureModel = {
      elements: BEFORE.elements.map((e) => (e.key === 'api' ? { ...e, key: 'backend' } : e)),
      relations: [
        { fromKey: 'backend', toKey: 'db', label: 'Reads' },
        { fromKey: 'backend', toKey: 'mailer', label: 'Notifies' },
      ],
    }
    expect(
      modelDelta(BEFORE, relationsRenamed, { renames: [{ from: 'api', to: 'backend' }] }),
    ).toEqual({
      ...EMPTY_DELTA,
      renamedElements: [{ from: 'api', to: 'backend', attributes: [] }],
      addedRelations: [{ fromKey: 'backend', toKey: 'mailer', label: 'Notifies' }],
      removedRelations: [{ fromKey: 'api', toKey: 'mailer', label: 'Sends' }],
    })
  })

  it('follows a chain of key changes and ignores those the copies do not show', () => {
    const after: ArchitectureModel = {
      elements: BEFORE.elements.map((e) => (e.key === 'db' ? { ...e, key: 'store' } : e)),
      relations: [
        { fromKey: 'api', toKey: 'store', label: 'Reads' },
        { fromKey: 'api', toKey: 'mailer', label: 'Sends' },
      ],
    }
    const renames = [
      { from: 'db', to: 'database' },
      { from: 'database', to: 'store' },
      { from: 'ghost', to: 'spirit' },
      { from: 'mailer', to: 'postman' },
    ]
    expect(modelDelta(BEFORE, after, { renames })).toEqual({
      ...EMPTY_DELTA,
      renamedElements: [{ from: 'db', to: 'store', attributes: [] }],
    })
  })

  it('tells a renamed element from a new one that took its old key', () => {
    const after: ArchitectureModel = {
      elements: [
        ...BEFORE.elements.map((e) => (e.key === 'api' ? { ...e, key: 'backend' } : e)),
        element('api', 'container', { label: 'New API' }),
      ],
      relations: [],
    }
    const delta = modelDelta(BEFORE, after, { renames: [{ from: 'api', to: 'backend' }] })
    expect(delta.renamedElements).toEqual([{ from: 'api', to: 'backend', attributes: [] }])
    expect(delta.addedElements.map((e) => e.key)).toEqual(['api'])
    expect(delta.changedElements).toEqual([])
  })

  it('gives the same delta whatever the order of the rows', () => {
    const after: ArchitectureModel = {
      elements: [
        element('shop', 'system', { label: 'Shop' }),
        element('backend', 'container', { parentKey: 'shop' }),
        element('cache', 'container'),
        element('queue', 'container'),
      ],
      relations: [
        { fromKey: 'backend', toKey: 'cache', label: 'Caches' },
        { fromKey: 'backend', toKey: 'queue', label: 'Sends' },
      ],
    }
    const options = { renames: [{ from: 'api', to: 'backend' }] }
    const forward = modelDelta(BEFORE, after, options)
    const reversed = (m: ArchitectureModel) => ({
      elements: [...m.elements].reverse(),
      relations: [...m.relations].reverse(),
    })
    expect(modelDelta(reversed(BEFORE), reversed(after), options)).toEqual(forward)
    expect(forward.addedElements.map((e) => e.key)).toEqual(['cache', 'queue'])
    expect(forward.removedElements.map((e) => e.key)).toEqual(['db', 'mailer'])
    expect(forward.addedRelations.map((r) => r.toKey)).toEqual(['cache', 'queue'])
    expect(forward.removedRelations.map((r) => r.toKey)).toEqual(['db', 'mailer'])
  })
})
