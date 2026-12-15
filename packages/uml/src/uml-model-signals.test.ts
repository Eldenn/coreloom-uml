import { describe, expect, it } from 'vitest'
import {
  type ArchitectureModel,
  type C4Diagram,
  MODEL_SIGNAL_CODES,
  type ModelAppearances,
  type ModelElement,
  type ModelRelation,
  modelSignals,
  type SequenceDiagram,
  viewAppearances,
} from './index.ts'

const element = (
  key: string,
  kind: ModelElement['kind'],
  extra: Partial<ModelElement> = {},
): ModelElement => ({ key, kind, label: key, status: 'current', tags: [], links: [], ...extra })

const ELEMENTS: ModelElement[] = [
  element('customer', 'person'),
  element('shop', 'system'),
  element('api', 'container', { parentKey: 'shop', technology: 'Go' }),
  element('orders', 'component', { parentKey: 'api' }),
]

const RELATIONS: ModelRelation[] = [
  { fromKey: 'customer', toKey: 'api', label: 'Buys' },
  { fromKey: 'orders', toKey: 'api', label: 'Uses' },
]

/** Every element and relation drawn. */
const everywhere = (model: ArchitectureModel): ModelAppearances => ({
  elementKeys: new Set(model.elements.map((e) => e.key)),
  relations: model.relations,
})

const signals = (model: ArchitectureModel, appearances = everywhere(model)) =>
  modelSignals(model, appearances).map((s) => `${s.code}:${s.keys.join(',')}`)

const withElement = (key: string, extra: Partial<ModelElement>): ArchitectureModel => ({
  elements: ELEMENTS.map((e) => (e.key === key ? { ...e, ...extra } : e)),
  relations: RELATIONS,
})

const CLEAN: ArchitectureModel = { elements: ELEMENTS, relations: RELATIONS }

describe('modelSignals', () => {
  it('finds nothing in a model whose elements and relations are all drawn and complete', () => {
    expect(modelSignals(CLEAN, everywhere(CLEAN))).toEqual([])
  })

  it('signals an element in no view', () => {
    const appearances = {
      elementKeys: new Set(['customer', 'shop', 'api']),
      relations: RELATIONS,
    }
    expect(modelSignals(CLEAN, appearances)).toEqual([
      { code: 'element_in_no_view', message: 'orders is drawn in no view.', keys: ['orders'] },
    ])
  })

  it('signals a container without technology, an empty one included', () => {
    expect(signals(withElement('api', { technology: undefined }))).toEqual([
      'container_without_technology:api',
    ])
    expect(signals(withElement('api', { technology: '  ' }))).toEqual([
      'container_without_technology:api',
    ])
  })

  it('signals a container without a system and a component without a container', () => {
    expect(signals(withElement('api', { parentKey: undefined }))).toEqual([
      'container_without_system:api',
    ])
    expect(signals(withElement('orders', { parentKey: undefined }))).toEqual([
      'component_without_container:orders',
    ])
  })

  it('signals a relation without a label', () => {
    const relation = { fromKey: 'customer', toKey: 'shop', label: '' }
    const model = { elements: ELEMENTS, relations: [...RELATIONS, relation] }
    expect(modelSignals(model, everywhere(model))).toEqual([
      {
        code: 'relation_without_label',
        message: 'Relation customer -> shop has no label.',
        keys: ['customer', 'shop'],
        relation,
      },
    ])
  })

  it('signals a relation in no view', () => {
    const appearances = {
      elementKeys: everywhere(CLEAN).elementKeys,
      relations: RELATIONS.slice(0, 1),
    }
    expect(modelSignals(CLEAN, appearances)).toEqual([
      {
        code: 'relation_in_no_view',
        message: 'Relation orders -> api "Uses" is drawn in no view.',
        keys: ['orders', 'api'],
        relation: RELATIONS[1],
      },
    ])
  })

  it('signals a deprecated element a current one still calls, not one a deprecated one calls', () => {
    const model = withElement('api', { status: 'deprecated' })
    expect(modelSignals(model, everywhere(model))).toEqual([
      {
        code: 'deprecated_still_called',
        message:
          'api is deprecated but customer, which is current, still calls it (Relation customer -> api "Buys").',
        keys: ['api', 'customer'],
        relation: RELATIONS[0],
      },
      {
        code: 'deprecated_still_called',
        message:
          'api is deprecated but orders, which is current, still calls it (Relation orders -> api "Uses").',
        keys: ['api', 'orders'],
        relation: RELATIONS[1],
      },
    ])
    const callers = ['api', 'customer', 'orders']
    const allDeprecated = {
      elements: ELEMENTS.map((e) =>
        callers.includes(e.key) ? { ...e, status: 'deprecated' as const } : e,
      ),
      relations: RELATIONS,
    }
    expect(signals(allDeprecated)).toEqual([])
    const plannedCaller = {
      elements: ELEMENTS.map((e) =>
        e.key === 'api'
          ? { ...e, status: 'deprecated' as const }
          : e.key === 'customer'
            ? { ...e, status: 'planned' as const }
            : e,
      ),
      relations: RELATIONS,
    }
    expect(signals(plannedCaller)).toEqual(['deprecated_still_called:api,orders'])
  })

  it('sorts by code, then keys, whatever the order of the rows, and counts a duplicate once', () => {
    const model: ArchitectureModel = {
      elements: [
        element('b', 'container'),
        element('a', 'container'),
        element('a', 'container'),
        element('c', 'component'),
      ],
      relations: [
        { fromKey: 'b', toKey: 'a', label: '' },
        { fromKey: 'a', toKey: 'b', label: '' },
        { fromKey: 'a', toKey: 'b', label: '' },
      ],
    }
    const none: ModelAppearances = { elementKeys: new Set(), relations: [] }
    const forward = modelSignals(model, none)
    const backward = modelSignals(
      { elements: [...model.elements].reverse(), relations: [...model.relations].reverse() },
      none,
    )
    expect(forward.map((s) => s.code)).toEqual(
      [...forward.map((s) => s.code)].sort(
        (x, y) => MODEL_SIGNAL_CODES.indexOf(x) - MODEL_SIGNAL_CODES.indexOf(y),
      ),
    )
    expect(forward.map((s) => `${s.code}:${s.keys.join(',')}`)).toEqual([
      'element_in_no_view:a',
      'element_in_no_view:b',
      'element_in_no_view:c',
      'container_without_technology:a',
      'container_without_technology:b',
      'container_without_system:a',
      'container_without_system:b',
      'component_without_container:c',
      'relation_without_label:a,b',
      'relation_without_label:b,a',
      'relation_in_no_view:a,b',
      'relation_in_no_view:b,a',
    ])
    expect(backward).toEqual(forward)
  })
})

describe('viewAppearances', () => {
  const MODEL: ArchitectureModel = {
    elements: [...ELEMENTS, element('mailer', 'system')],
    relations: [...RELATIONS, { fromKey: 'api', toKey: 'mailer', label: 'Sends' }],
  }

  it('reads the linked boxes, frames, participants and stored relations the views draw', () => {
    const container: C4Diagram = {
      kind: 'c4',
      level: 'container',
      elements: [
        { id: 'customer', kind: 'person', label: 'Customer' },
        { id: 'api', kind: 'container', label: 'API', boundary: 'shop' },
        { id: 'mailer', kind: 'container', label: 'Mailer' },
        { id: 'cache', kind: 'container', label: 'Cache' },
      ],
      boundaries: [{ id: 'shop', label: 'Shop', kind: 'system' }],
      relations: [
        { from: 'customer', to: 'api', label: 'Buys' },
        { from: 'customer', to: 'api', label: 'Browses' },
        { from: 'api', to: 'mailer', label: 'Sends' },
        { from: 'api', to: 'cache', label: 'Caches' },
      ],
    }
    const sequence: SequenceDiagram = {
      kind: 'sequence',
      participants: [{ id: 'orders' }, { id: 'stranger' }],
      steps: [],
    }
    const appearances = viewAppearances(MODEL, [
      container,
      sequence,
      { kind: 'class', classes: [], relations: [] },
    ])
    expect([...appearances.elementKeys]).toEqual(['api', 'customer', 'orders', 'shop'])
    expect(appearances.relations).toEqual([{ fromKey: 'customer', toKey: 'api', label: 'Buys' }])
    expect(modelSignals(MODEL, appearances).map((s) => `${s.code}:${s.keys.join(',')}`)).toEqual([
      'element_in_no_view:mailer',
      'relation_in_no_view:api,mailer',
      'relation_in_no_view:orders,api',
    ])
  })
})
