import { describe, expect, it } from 'vitest'
import {
  type C4Diagram,
  drawsKey,
  type LinkedRelationRef,
  type ModelElementKind,
  ModelRemoveError,
  relabelRelationInView,
  removeElementFromView,
  removeRelationFromView,
  type SequenceDiagram,
  type UmlSpec,
} from './index.ts'

const C4: C4Diagram = {
  kind: 'c4',
  level: 'component',
  elements: [
    { id: 'orders', kind: 'component', label: 'Orders', boundary: 'api' },
    { id: 'customer', kind: 'person', label: 'Customer' },
    { id: 'db', kind: 'container', label: 'DB', shape: 'database', boundary: 'shop' },
  ],
  boundaries: [
    { id: 'shop', label: 'Shop', kind: 'system' },
    { id: 'api', label: 'API', kind: 'container', parent: 'shop' },
    { id: 'internals', label: 'Internals', parent: 'api' },
  ],
  relations: [
    { from: 'customer', to: 'api', label: 'Uses' },
    { from: 'api', to: 'orders' },
    { from: 'orders', to: 'db', label: 'Reads', technology: 'SQL' },
    { from: 'orders', to: 'db', label: 'Writes' },
  ],
  layout: { api: { x: 1, y: 2 }, orders: { x: 3, y: 4 } },
}

const SEQUENCE: SequenceDiagram = {
  kind: 'sequence',
  participants: [{ id: 'customer', kind: 'actor' }, { id: 'api' }, { id: 'db' }, { id: 'idle' }],
  steps: [
    { type: 'message', from: 'customer', to: 'api', text: 'Checkout', arrow: 'sync' },
    {
      type: 'block',
      kind: 'loop',
      sections: [
        {
          label: 'each line',
          steps: [{ type: 'note', position: 'over', participants: ['db'], text: 'Lock' }],
        },
      ],
    },
  ],
}

const el = (key: string, kind: ModelElementKind) => ({ key, kind })

const deepFrozen = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFrozen(inner)
    Object.freeze(value)
  }
  return value
}

describe('drawsKey', () => {
  it('finds C4 elements and boundaries and sequence participants only', () => {
    expect(drawsKey(C4, 'orders')).toBe(true)
    expect(drawsKey(C4, 'internals')).toBe(true)
    expect(drawsKey(C4, 'nope')).toBe(false)
    expect(drawsKey(SEQUENCE, 'idle')).toBe(true)
    expect(drawsKey({ kind: 'class', classes: [], relations: [] } as UmlSpec, 'idle')).toBe(false)
  })
})

describe('removeElementFromView', () => {
  it('removes a C4 element, its relations and its layout entry', () => {
    const view = removeElementFromView(
      deepFrozen(structuredClone(C4)),
      el('orders', 'component'),
    ) as C4Diagram
    expect(view.elements.map((e) => e.id)).toEqual(['customer', 'db'])
    expect(view.relations).toEqual([{ from: 'customer', to: 'api', label: 'Uses' }])
    expect(view.layout).toEqual({ api: { x: 1, y: 2 } })
    expect(view.boundaries).toEqual(C4.boundaries)
  })

  it('moves the children of a removed boundary to its parent boundary', () => {
    const view = removeElementFromView(C4, el('api', 'container')) as C4Diagram
    expect(view.boundaries).toEqual([
      { id: 'shop', label: 'Shop', kind: 'system' },
      { id: 'internals', label: 'Internals', parent: 'shop' },
    ])
    expect(view.elements.find((e) => e.id === 'orders')?.boundary).toBe('shop')
    expect(view.relations.some((r) => r.from === 'api' || r.to === 'api')).toBe(false)
    expect(view.layout).toEqual({ orders: { x: 3, y: 4 } })
  })

  it('moves the children of a top boundary out of any boundary', () => {
    const view = removeElementFromView(C4, el('shop', 'system')) as C4Diagram
    expect(view.boundaries?.find((b) => b.id === 'api')).toEqual({
      id: 'api',
      label: 'API',
      kind: 'container',
    })
    const db = view.elements.find((e) => e.id === 'db')
    expect(db && 'boundary' in db).toBe(false)
  })

  it('removes a sequence participant no step names', () => {
    const view = removeElementFromView(SEQUENCE, el('idle', 'container')) as SequenceDiagram
    expect(view.participants.map((p) => p.id)).toEqual(['customer', 'api', 'db'])
    expect(view.steps).toEqual(SEQUENCE.steps)
  })

  it('refuses a participant a step names, nested blocks included', () => {
    expect(() => removeElementFromView(SEQUENCE, el('api', 'container'))).toThrow(ModelRemoveError)
    try {
      removeElementFromView(SEQUENCE, el('db', 'container'))
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(ModelRemoveError)
      expect((error as ModelRemoveError).code).toBe('participant_in_use')
      expect((error as ModelRemoveError).key).toBe('db')
    }
  })

  it('returns the same view when the key is not drawn, and other kinds as they are', () => {
    expect(removeElementFromView(C4, el('nope', 'system'))).toBe(C4)
    expect(removeElementFromView(SEQUENCE, el('nope', 'container'))).toBe(SEQUENCE)
    const other = { kind: 'class', classes: [], relations: [] } as unknown as UmlSpec
    expect(removeElementFromView(other, el('orders', 'component'))).toBe(other)
  })

  it('leaves a box or a boundary of that id but another kind, with its relations', () => {
    const view: C4Diagram = {
      kind: 'c4',
      level: 'context',
      elements: [
        { id: 'api', kind: 'system', label: 'API system' },
        { id: 'web', kind: 'container', label: 'Web', boundary: 'shop' },
      ],
      boundaries: [{ id: 'shop', label: 'Shop', kind: 'enterprise' }],
      relations: [
        { from: 'web', to: 'api', label: 'Calls' },
        { from: 'api', to: 'shop' },
      ],
      layout: { api: { x: 1, y: 1 } },
    }
    // The model's `api` is a container, its `shop` a system: neither is linked here.
    expect(removeElementFromView(view, el('api', 'container'))).toBe(view)
    expect(removeElementFromView(view, el('shop', 'system'))).toBe(view)
    // The same id with the model's kind is removed.
    const removed = removeElementFromView(view, el('api', 'system')) as C4Diagram
    expect(removed.elements.map((e) => e.id)).toEqual(['web'])
    expect(removed.relations).toEqual([])
    expect(removed.layout).toEqual({})
  })

  it('shares nothing with the input', () => {
    const view = removeElementFromView(C4, el('customer', 'person')) as C4Diagram
    expect(view.elements[0]).not.toBe(C4.elements[0])
    expect(view.elements[0]).toEqual(C4.elements[0])
  })
})

/** The model's kinds of the boxes of `C4`, for the relations' ends. */
const KINDS: Record<string, ModelElementKind> = {
  orders: 'component',
  customer: 'person',
  db: 'container',
  api: 'container',
  shop: 'system',
}

const rel = (fromKey: string, toKey: string, label: string): LinkedRelationRef => ({
  fromKey,
  toKey,
  label,
  fromKind: KINDS[fromKey] ?? 'system',
  toKind: KINDS[toKey] ?? 'system',
})

/** `web` (a container) reads `db`, drawn here as a system while the model's `db` is a container. */
const OTHER_KIND: C4Diagram = {
  kind: 'c4',
  level: 'container',
  elements: [
    { id: 'web', kind: 'container', label: 'Web' },
    { id: 'db', kind: 'system', label: 'Billing' },
  ],
  relations: [{ from: 'web', to: 'db', label: 'Reads' }],
}
const webReadsDb: LinkedRelationRef = {
  fromKey: 'web',
  toKey: 'db',
  label: 'Reads',
  fromKind: 'container',
  toKind: 'container',
}

describe('removeRelationFromView', () => {
  it('removes the relation with those ends and label only', () => {
    const view = removeRelationFromView(C4, rel('orders', 'db', 'Reads')) as C4Diagram
    expect(view.relations).toEqual([
      { from: 'customer', to: 'api', label: 'Uses' },
      { from: 'api', to: 'orders' },
      { from: 'orders', to: 'db', label: 'Writes' },
    ])
  })

  it('reads a missing label as the empty label, and links a boundary end', () => {
    const view = removeRelationFromView(C4, rel('api', 'orders', ''))
    expect((view as C4Diagram).relations).toHaveLength(3)
  })

  it('returns the same view when it draws no such relation', () => {
    expect(removeRelationFromView(C4, rel('db', 'orders', 'Reads'))).toBe(C4)
    expect(removeRelationFromView(SEQUENCE, rel('customer', 'api', ''))).toBe(SEQUENCE)
  })

  it('returns the same view when an end of that id is drawn as another kind', () => {
    expect(removeRelationFromView(OTHER_KIND, webReadsDb)).toBe(OTHER_KIND)
    // A boundary end of another kind is not linked either.
    expect(removeRelationFromView(C4, { ...rel('api', 'orders', ''), fromKind: 'system' })).toBe(C4)
    // With the kind the view draws, the relation is the model's.
    const removed = removeRelationFromView(OTHER_KIND, { ...webReadsDb, toKind: 'system' })
    expect((removed as C4Diagram).relations).toEqual([])
  })
})

describe('relabelRelationInView', () => {
  const reads = rel('orders', 'db', 'Reads')

  it('relabels the relation and keeps its technology', () => {
    const view = relabelRelationInView(C4, reads, 'Queries') as C4Diagram
    expect(view.relations[2]).toEqual({
      from: 'orders',
      to: 'db',
      label: 'Queries',
      technology: 'SQL',
    })
    expect(C4.relations[2]?.label).toBe('Reads')
  })

  it('removes the label for an empty one, and labels an unlabelled relation', () => {
    const cleared = relabelRelationInView(C4, reads, '') as C4Diagram
    expect(cleared.relations[2]).toEqual({ from: 'orders', to: 'db', technology: 'SQL' })
    const labelled = relabelRelationInView(C4, rel('api', 'orders', ''), 'Calls') as C4Diagram
    expect(labelled.relations[1]).toEqual({ from: 'api', to: 'orders', label: 'Calls' })
  })

  it('drops the relabelled relation when the view already draws the new one', () => {
    const view = relabelRelationInView(C4, reads, 'Writes') as C4Diagram
    expect(view.relations.filter((r) => r.from === 'orders')).toEqual([
      { from: 'orders', to: 'db', label: 'Writes' },
    ])
  })

  it('returns the same view for the same label, no such relation or another kind', () => {
    expect(relabelRelationInView(C4, reads, 'Reads')).toBe(C4)
    expect(relabelRelationInView(C4, { ...reads, label: 'Deletes' }, 'X')).toBe(C4)
    expect(relabelRelationInView(SEQUENCE, reads, 'X')).toBe(SEQUENCE)
  })

  it('returns the same view when an end of that id is drawn as another kind', () => {
    expect(relabelRelationInView(OTHER_KIND, webReadsDb, 'Queries')).toBe(OTHER_KIND)
    expect(relabelRelationInView(C4, { ...reads, fromKind: 'container' }, 'Queries')).toBe(C4)
  })
})
