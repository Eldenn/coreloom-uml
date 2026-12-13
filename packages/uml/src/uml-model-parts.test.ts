import { describe, expect, it } from 'vitest'
import {
  type ArchitectureModel,
  type C4Diagram,
  elementPartLabel,
  hydrateView,
  linkedElementNamed,
  type ModelElement,
  type SequenceDiagram,
} from './index.ts'

const element = (
  key: string,
  kind: ModelElement['kind'],
  label: string,
  extra: Partial<ModelElement> = {},
): ModelElement => ({ key, kind, label, status: 'current', tags: [], links: [], ...extra })

const MODEL: ArchitectureModel = {
  elements: [
    element('shop', 'system', 'Shop'),
    element('api', 'container', 'Payments API', { parentKey: 'shop' }),
    element('db', 'container', 'Database', { parentKey: 'shop' }),
  ],
  relations: [{ fromKey: 'api', toKey: 'db', label: 'Reads' }],
}

const VIEW: C4Diagram = {
  kind: 'c4',
  level: 'container',
  boundaries: [{ id: 'shop', label: 'Shop', kind: 'system' }],
  elements: [
    { id: 'api', kind: 'container', label: 'API', boundary: 'shop' },
    { id: 'db', kind: 'container', label: 'Database', boundary: 'shop' },
    { id: 'cache', kind: 'container', label: 'Cache' },
  ],
  relations: [{ from: 'api', to: 'db', label: 'Reads' }],
}

describe('linkedElementNamed', () => {
  it('names the linked box or frame a line names in the view as served', () => {
    const served = hydrateView(VIEW, MODEL)
    expect(linkedElementNamed(served, MODEL, 'Payments API')).toBe('api')
    expect(linkedElementNamed(served, MODEL, 'Shop')).toBe('shop')
    // The stored line is gone from the served view: the owner never saw it.
    expect(linkedElementNamed(served, MODEL, 'API')).toBeNull()
  })

  it('names nothing for an unlinked box, an unknown line or two boxes of that line', () => {
    const served = hydrateView(VIEW, MODEL)
    expect(linkedElementNamed(served, MODEL, 'Cache')).toBeNull()
    expect(linkedElementNamed(served, MODEL, 'Nothing')).toBeNull()
    const twice: C4Diagram = {
      ...VIEW,
      elements: [...VIEW.elements, { id: 'db2', kind: 'container', label: 'Database' }],
    }
    expect(linkedElementNamed(hydrateView(twice, MODEL), MODEL, 'Database')).toBeNull()
  })

  it('names nothing for a box drawn as another kind than the model', () => {
    const asSystem: C4Diagram = {
      ...VIEW,
      elements: [{ id: 'db', kind: 'system', label: 'Database' }],
    }
    expect(linkedElementNamed(hydrateView(asSystem, MODEL), MODEL, 'Database')).toBeNull()
  })

  it('names a linked participant of a sequence by its served line', () => {
    const sequence: SequenceDiagram = {
      kind: 'sequence',
      participants: [{ id: 'api' }, { id: 'client', label: 'Client' }],
      steps: [{ type: 'message', from: 'client', to: 'api', arrow: 'sync', text: 'pay' }],
    }
    const served = hydrateView(sequence, MODEL)
    expect(linkedElementNamed(served, MODEL, 'Payments API')).toBe('api')
    expect(linkedElementNamed(served, MODEL, 'Client')).toBeNull()
  })

  it('names nothing in a view of a kind the model does not link', () => {
    const classes = {
      kind: 'class',
      classes: [{ id: 'api', label: 'Payments API' }],
      relations: [],
    } as const
    expect(linkedElementNamed(classes as never, MODEL, 'Payments API')).toBeNull()
  })
})

describe('elementPartLabel', () => {
  it('gives the line an element part names a drawn box or participant by, back again', () => {
    const served = hydrateView(VIEW, MODEL)
    expect(elementPartLabel(served, 'api')).toBe('Payments API')
    expect(linkedElementNamed(served, MODEL, elementPartLabel(served, 'api') ?? '')).toBe('api')
    expect(elementPartLabel(VIEW, 'api')).toBe('API')
    expect(elementPartLabel(VIEW, 'shop')).toBe('Shop')
    expect(elementPartLabel(VIEW, 'nothing')).toBeNull()
    const classes = { kind: 'class', classes: [{ id: 'api' }], relations: [] } as const
    expect(elementPartLabel(classes as never, 'api')).toBeNull()
  })
})
