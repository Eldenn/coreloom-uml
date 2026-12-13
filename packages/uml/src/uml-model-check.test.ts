import { describe, expect, it } from 'vitest'
import {
  type ArchitectureModel,
  architectureModelSchema,
  checkModel,
  MODEL_ELEMENT_KINDS,
  MODEL_LIMITS,
  type ModelElement,
  type ModelKindRegistry,
} from './index.ts'

const element = (
  key: string,
  kind: ModelElement['kind'],
  extra: Partial<ModelElement> = {},
): ModelElement => ({ key, kind, label: key, status: 'current', tags: [], links: [], ...extra })

const SHOP: ArchitectureModel = {
  elements: [
    element('customer', 'person'),
    element('shop', 'system'),
    element('api', 'container', { parentKey: 'shop', technology: 'AdonisJS' }),
    element('orders', 'component', { parentKey: 'api' }),
  ],
  relations: [
    { fromKey: 'customer', toKey: 'api', label: 'Uses' },
    { fromKey: 'api', toKey: 'orders', label: '' },
  ],
}

const codes = (model: ArchitectureModel, kinds?: ModelKindRegistry) =>
  checkModel(model, kinds).map((p) => [p.code, p.key ?? p.relation])

describe('checkModel', () => {
  it('finds nothing wrong in a coherent model, which also matches the schema', () => {
    expect(checkModel(SHOP)).toEqual([])
    expect(architectureModelSchema.safeParse(SHOP).success).toBe(true)
  })

  it('requires the parent of a container to be a system', () => {
    const model = {
      ...SHOP,
      elements: [element('team', 'person'), element('web', 'container', { parentKey: 'team' })],
      relations: [],
    }
    expect(codes(model)).toEqual([['parent_kind', 'web']])
    expect(checkModel(model)[0]?.message).toBe(
      'Element web: the parent of a container must be a system, not a person.',
    )
  })

  it('requires the parent of a component to be a container', () => {
    const ok = { elements: SHOP.elements, relations: [] }
    expect(codes(ok)).toEqual([])
    const wrong = {
      elements: [element('shop', 'system'), element('orders', 'component', { parentKey: 'shop' })],
      relations: [],
    }
    expect(codes(wrong)).toEqual([['parent_kind', 'orders']])
  })

  it('gives a person or a system no parent', () => {
    const model = {
      elements: [element('shop', 'system'), element('user', 'person', { parentKey: 'shop' })],
      relations: [],
    }
    expect(checkModel(model)).toMatchObject([
      { code: 'parent_kind', key: 'user', message: 'Element user: a person has no parent.' },
    ])
  })

  it('reports a parent that is not in the model', () => {
    const model = { elements: [element('api', 'container', { parentKey: 'ghost' })], relations: [] }
    expect(codes(model)).toEqual([['parent_missing', 'api']])
  })

  it('reports a cycle of parents', () => {
    // A registry where containers nest, so only the cycle is wrong.
    const nesting: ModelKindRegistry = {
      ...MODEL_ELEMENT_KINDS,
      container: { parentKinds: ['system', 'container'], parentRequired: false },
    }
    const cycle = {
      elements: [
        element('a', 'container', { parentKey: 'b' }),
        element('b', 'container', { parentKey: 'a' }),
        element('c', 'container', { parentKey: 'a' }),
      ],
      relations: [],
    }
    expect(codes(cycle, nesting)).toEqual([
      ['parent_cycle', 'a'],
      ['parent_cycle', 'b'],
    ])
    const chain = {
      elements: [element('a', 'container'), element('b', 'container', { parentKey: 'a' })],
      relations: [],
    }
    expect(codes(chain, nesting)).toEqual([])
    const self = { elements: [element('a', 'container', { parentKey: 'a' })], relations: [] }
    expect(codes(self)).toEqual([
      ['parent_kind', 'a'],
      ['parent_cycle', 'a'],
    ])
  })

  it('requires a parent where the registry says so, and only there', () => {
    const strict: ModelKindRegistry = {
      ...MODEL_ELEMENT_KINDS,
      container: { parentKinds: ['system'], parentRequired: true },
    }
    const model = { elements: [element('api', 'container')], relations: [] }
    expect(codes(model)).toEqual([])
    expect(codes(model, strict)).toEqual([['parent_required', 'api']])
  })

  it('requires unique keys', () => {
    const model = {
      elements: [element('api', 'container'), element('api', 'system')],
      relations: [],
    }
    expect(codes(model)).toEqual([['duplicate_key', 'api']])
  })

  it('requires keys in the shape of a Mermaid identifier', () => {
    for (const key of ['api', 'web_app', '_internal', 'Api2'])
      expect(codes({ elements: [element(key, 'system')], relations: [] })).toEqual([])
    for (const key of [
      '2fa',
      'web-app',
      'web app',
      'a.b',
      '',
      'x'.repeat(MODEL_LIMITS.keyLength + 1),
      '-'.repeat(MODEL_LIMITS.keyLength + 1),
    ])
      expect(codes({ elements: [element(key, 'system', { label: 'X' })], relations: [] })).toEqual([
        ['invalid_key', key],
      ])
  })

  it('refuses the reserved words as keys, whatever their case', () => {
    for (const key of ['title', 'Title', 'SKINPARAM', 'header'])
      expect(codes({ elements: [element(key, 'system')], relations: [] })).toEqual([
        ['invalid_key', key],
      ])
    expect(codes({ elements: [element('header_service', 'system')], relations: [] })).toEqual([])
  })

  it('orders problems by key and relation, whatever the order of the rows', () => {
    const model: ArchitectureModel = {
      elements: [
        element('web', 'container', { parentKey: 'ghost' }),
        element('api', 'container', { parentKey: 'customer' }),
        element('customer', 'person'),
      ],
      relations: [
        { fromKey: 'web', toKey: 'nowhere', label: '' },
        { fromKey: 'api', toKey: 'nowhere', label: '' },
      ],
    }
    const reversed = {
      elements: [...model.elements].reverse(),
      relations: [...model.relations].reverse(),
    }
    const expected = [
      ['parent_kind', 'api'],
      ['parent_missing', 'web'],
      ['relation_end_missing', { fromKey: 'api', toKey: 'nowhere', label: '' }],
      ['relation_end_missing', { fromKey: 'web', toKey: 'nowhere', label: '' }],
    ]
    expect(codes(model)).toEqual(expected)
    expect(codes(reversed)).toEqual(expected)
  })

  it('requires both ends of a relation to be in the model', () => {
    const model = { ...SHOP, relations: [{ fromKey: 'customer', toKey: 'billing', label: 'Pays' }] }
    expect(codes(model)).toEqual([
      ['relation_end_missing', { fromKey: 'customer', toKey: 'billing', label: 'Pays' }],
    ])
  })

  it('refuses two relations with the same ends and label', () => {
    const uses = { fromKey: 'customer', toKey: 'api', label: 'Uses' }
    const model = {
      ...SHOP,
      relations: [uses, { ...uses, label: 'Pays' }, { ...uses, technology: 'HTTPS' }],
    }
    expect(codes(model)).toEqual([['duplicate_relation', uses]])
  })

  it('checks every bound of the schema', () => {
    const model: ArchitectureModel = {
      elements: [
        element('shop', 'system', {
          label: 'x'.repeat(MODEL_LIMITS.labelLength + 1),
          tags: Array.from({ length: MODEL_LIMITS.tags + 1 }, (_, i) => `t${i}`),
          links: [{ url: 'ftp://example.com/repo' }, { url: 'https://example.com/docs' }],
        }),
      ],
      relations: [],
    }
    expect(checkModel(model).map((p) => [p.code, p.message.split(':')[1]?.trim()])).toEqual([
      ['invalid_value', 'label'],
      ['invalid_value', 'tags'],
      ['invalid_value', 'links.0.url'],
    ])
    const empty = { elements: [element('shop', 'system', { label: '' })], relations: [] }
    expect(codes(empty)).toEqual([['invalid_value', 'shop']])
  })
})
