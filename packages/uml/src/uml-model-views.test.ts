import { describe, expect, it } from 'vitest'
import {
  type ArchitectureModel,
  type C4Diagram,
  hydrateView,
  linkedKeys,
  type ModelElement,
  type SequenceDiagram,
  type UmlSpec,
} from './index.ts'

const element = (
  key: string,
  kind: ModelElement['kind'],
  extra: Partial<ModelElement> = {},
): ModelElement => ({ key, kind, label: key, status: 'current', tags: [], links: [], ...extra })

const MODEL: ArchitectureModel = {
  elements: [
    element('customer', 'person', { label: 'Customer', description: 'Buys things' }),
    element('shop', 'system', { label: 'Online shop' }),
    element('api', 'container', {
      parentKey: 'shop',
      label: 'Shop API',
      technology: 'AdonisJS',
      description: 'Serves the shop',
    }),
    element('db', 'container', { parentKey: 'shop', label: 'Database', shape: 'database' }),
    element('mailer', 'system', { label: 'Mailer', external: true }),
  ],
  relations: [
    { fromKey: 'api', toKey: 'db', label: 'Reads', technology: 'SQL' },
    { fromKey: 'customer', toKey: 'api', label: '' },
  ],
}

const STALE: C4Diagram = {
  kind: 'c4',
  level: 'container',
  elements: [
    { id: 'customer', kind: 'person', label: 'Client' },
    { id: 'api', kind: 'container', label: 'API', technology: 'Express', external: true },
    { id: 'db', kind: 'container', label: 'DB', boundary: 'other' },
    { id: 'mailer', kind: 'container', label: 'Mail service' },
    { id: 'cache', kind: 'container', label: 'Cache' },
  ],
  boundaries: [
    { id: 'shop', label: 'Shop', kind: 'system' },
    { id: 'other', label: 'Other', kind: 'boundary' },
  ],
  relations: [
    { from: 'api', to: 'db', label: 'Reads', technology: 'JDBC' },
    { from: 'customer', to: 'api', technology: 'HTTPS' },
    { from: 'api', to: 'cache', label: 'Caches', technology: 'RESP' },
  ],
  layout: { api: { x: 10, y: 20 } },
}

describe('hydrateView', () => {
  it('puts the model attributes into a C4 view without adding or removing anything', () => {
    const before = structuredClone(STALE)
    const view = hydrateView(STALE, MODEL) as C4Diagram
    expect(STALE).toEqual(before)
    expect(view.elements).toEqual([
      { id: 'customer', kind: 'person', label: 'Customer', description: 'Buys things' },
      {
        id: 'api',
        kind: 'container',
        label: 'Shop API',
        description: 'Serves the shop',
        technology: 'AdonisJS',
        boundary: 'shop',
      },
      { id: 'db', kind: 'container', label: 'Database', shape: 'database', boundary: 'shop' },
      // Drawn as a container but a system in the model: left as drawn.
      { id: 'mailer', kind: 'container', label: 'Mail service' },
      { id: 'cache', kind: 'container', label: 'Cache' },
    ])
    expect(view.boundaries).toEqual([
      { id: 'shop', label: 'Online shop', kind: 'system' },
      { id: 'other', label: 'Other', kind: 'boundary' },
    ])
    expect(view.relations).toEqual([
      { from: 'api', to: 'db', label: 'Reads', technology: 'SQL' },
      { from: 'customer', to: 'api' },
      { from: 'api', to: 'cache', label: 'Caches', technology: 'RESP' },
    ])
    expect(view.layout).toEqual(STALE.layout)
  })

  it('keeps a linked element where it is drawn when its parent is not drawn as a boundary', () => {
    const view: C4Diagram = {
      kind: 'c4',
      level: 'container',
      elements: [{ id: 'api', kind: 'container', label: 'API', boundary: 'zone' }],
      boundaries: [{ id: 'zone', label: 'Zone' }],
      relations: [],
    }
    const hydrated = hydrateView(view, MODEL) as C4Diagram
    expect(hydrated.elements[0]).toMatchObject({ label: 'Shop API', boundary: 'zone' })
  })

  it('gives a linked sequence participant the model label and keeps how it is drawn', () => {
    const view: SequenceDiagram = {
      kind: 'sequence',
      participants: [
        { id: 'customer', kind: 'actor' },
        { id: 'api', label: 'Backend' },
        { id: 'worker', label: 'Worker' },
      ],
      steps: [{ type: 'message', from: 'customer', to: 'api', text: 'GET /', arrow: 'sync' }],
    }
    const hydrated = hydrateView(view, MODEL) as SequenceDiagram
    expect(hydrated.participants).toEqual([
      { id: 'customer', kind: 'actor', label: 'Customer' },
      { id: 'api', label: 'Shop API' },
      { id: 'worker', label: 'Worker' },
    ])
    expect(hydrated.steps).toEqual(view.steps)
  })

  it('leaves views of other kinds alone', () => {
    const view: UmlSpec = { kind: 'class', classes: [{ id: 'api', label: 'API' }], relations: [] }
    expect(hydrateView(view, MODEL)).toEqual(view)
  })

  it('keeps a box in a plain sub-boundary drawn inside its parent boundary', () => {
    const view: C4Diagram = {
      kind: 'c4',
      level: 'container',
      elements: [
        { id: 'api', kind: 'container', label: 'API', boundary: 'backend' },
        { id: 'db', kind: 'container', label: 'DB', boundary: 'elsewhere' },
      ],
      boundaries: [
        { id: 'shop', label: 'Shop', kind: 'system' },
        { id: 'backend', label: 'Backend', kind: 'boundary', parent: 'shop' },
        { id: 'elsewhere', label: 'Elsewhere', kind: 'boundary' },
      ],
      relations: [],
    }
    const hydrated = hydrateView(view, MODEL) as C4Diagram
    expect(hydrated.elements.map((e) => [e.id, e.boundary])).toEqual([
      ['api', 'backend'],
      ['db', 'shop'],
    ])
  })

  it('gives a linked container boundary the parent the model says', () => {
    const model: ArchitectureModel = {
      elements: [
        element('a', 'system'),
        element('b', 'system'),
        element('api', 'container', { parentKey: 'a', label: 'API' }),
      ],
      relations: [],
    }
    const view: C4Diagram = {
      kind: 'c4',
      level: 'component',
      elements: [],
      boundaries: [
        { id: 'a', label: 'A', kind: 'system' },
        { id: 'b', label: 'B', kind: 'system' },
        { id: 'api', label: 'Api', kind: 'container', parent: 'b' },
      ],
      relations: [],
    }
    expect((hydrateView(view, model) as C4Diagram).boundaries?.[2]).toEqual({
      id: 'api',
      label: 'API',
      kind: 'container',
      parent: 'a',
    })
    // Never makes a boundary its own ancestor when the view nests them the other way round.
    const upsideDown: C4Diagram = {
      ...view,
      boundaries: [
        { id: 'api', label: 'Api', kind: 'container' },
        { id: 'a', label: 'A', kind: 'system', parent: 'api' },
      ],
    }
    expect((hydrateView(upsideDown, model) as C4Diagram).boundaries?.[0]?.parent).toBeUndefined()
  })

  it('gives the same view when hydrated twice', () => {
    const once = hydrateView(STALE, MODEL)
    expect(hydrateView(once, MODEL)).toEqual(once)
  })

  it('never mutates the input and shares nothing with it', () => {
    const deepFreeze = <T>(value: T): T => {
      if (value && typeof value === 'object') {
        for (const v of Object.values(value)) deepFreeze(v)
        Object.freeze(value)
      }
      return value
    }
    const frozen = deepFreeze(structuredClone(STALE))
    const sequence = deepFreeze({
      kind: 'sequence',
      participants: [{ id: 'api' }],
      steps: [{ type: 'note', position: 'over', participants: ['api'], text: 'n' }],
    } satisfies SequenceDiagram)
    const c4 = hydrateView(frozen, MODEL) as C4Diagram
    const seq = hydrateView(sequence, MODEL) as SequenceDiagram
    expect(c4.layout).not.toBe(frozen.layout)
    expect(c4.elements.at(-1)).not.toBe(frozen.elements.at(-1))
    expect(seq.steps[0]).not.toBe(sequence.steps[0])
  })
})

describe('linkedKeys', () => {
  it('lists the keys a view links, by kind for C4 boxes and boundaries', () => {
    // `mailer` is drawn as a container but is a system of the model; `cache` and `other` are not
    // in the model.
    expect([...linkedKeys(STALE, MODEL)].sort()).toEqual(['api', 'customer', 'db', 'shop'])
  })

  it('links a sequence participant whose id is a key, of any kind', () => {
    const view: SequenceDiagram = {
      kind: 'sequence',
      participants: [{ id: 'customer' }, { id: 'mailer' }, { id: 'stranger' }],
      steps: [],
    }
    expect([...linkedKeys(view, MODEL)].sort()).toEqual(['customer', 'mailer'])
  })

  it('links nothing in other kinds of views', () => {
    const view = { kind: 'class', classes: [], relations: [] } as unknown as UmlSpec
    expect(linkedKeys(view, MODEL).size).toBe(0)
  })
})
