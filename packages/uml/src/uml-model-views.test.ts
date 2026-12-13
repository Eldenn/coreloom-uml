import { describe, expect, it } from 'vitest'
import {
  type ArchitectureModel,
  type C4Diagram,
  hydrateView,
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
})
