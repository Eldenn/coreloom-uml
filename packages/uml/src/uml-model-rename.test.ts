import { describe, expect, it } from 'vitest'
import {
  type C4Diagram,
  ModelRenameError,
  renameKeyInView,
  type SequenceDiagram,
  type UmlSpec,
} from './index.ts'

const C4: C4Diagram = {
  kind: 'c4',
  level: 'component',
  elements: [
    { id: 'orders', kind: 'component', label: 'Orders', boundary: 'api' },
    { id: 'customer', kind: 'person', label: 'Customer' },
  ],
  boundaries: [
    { id: 'shop', label: 'Shop', kind: 'system' },
    { id: 'api', label: 'API', kind: 'container', parent: 'shop' },
  ],
  relations: [
    { from: 'customer', to: 'api', label: 'Uses' },
    { from: 'api', to: 'orders' },
  ],
  layout: { api: { x: 1, y: 2 }, orders: { x: 3, y: 4 } },
}

const SEQUENCE: SequenceDiagram = {
  kind: 'sequence',
  participants: [{ id: 'customer', kind: 'actor' }, { id: 'api' }, { id: 'db' }],
  steps: [
    { type: 'message', from: 'customer', to: 'api', text: 'Checkout', arrow: 'sync' },
    { type: 'activation', participant: 'api', active: true },
    {
      type: 'block',
      kind: 'alt',
      sections: [
        {
          label: 'in stock',
          steps: [
            { type: 'message', from: 'api', to: 'db', text: 'Reserve', arrow: 'sync' },
            {
              type: 'block',
              kind: 'loop',
              sections: [
                {
                  label: 'each line',
                  steps: [
                    { type: 'note', position: 'over', participants: ['api', 'db'], text: 'Lock' },
                  ],
                },
              ],
            },
          ],
        },
        {
          label: 'out of stock',
          steps: [{ type: 'activation', participant: 'api', active: false }],
        },
      ],
    },
  ],
}

describe('renameKeyInView', () => {
  it('rewrites every reference of a C4 view, boundaries and layout included', () => {
    const before = structuredClone(C4)
    expect(renameKeyInView(C4, 'api', 'backend')).toEqual({
      ...C4,
      elements: [
        { id: 'orders', kind: 'component', label: 'Orders', boundary: 'backend' },
        { id: 'customer', kind: 'person', label: 'Customer' },
      ],
      boundaries: [
        { id: 'shop', label: 'Shop', kind: 'system' },
        { id: 'backend', label: 'API', kind: 'container', parent: 'shop' },
      ],
      relations: [
        { from: 'customer', to: 'backend', label: 'Uses' },
        { from: 'backend', to: 'orders' },
      ],
      layout: { backend: { x: 1, y: 2 }, orders: { x: 3, y: 4 } },
    })
    expect(C4).toEqual(before)
    expect((renameKeyInView(C4, 'shop', 'store') as C4Diagram).boundaries?.[1]?.parent).toBe(
      'store',
    )
  })

  it('rewrites every step of a sequence diagram, inside nested blocks and notes', () => {
    const renamed = renameKeyInView(SEQUENCE, 'api', 'backend')
    expect(JSON.stringify(renamed)).not.toContain('"api"')
    expect(renamed).toEqual(JSON.parse(JSON.stringify(SEQUENCE).replaceAll('"api"', '"backend"')))
  })

  it('leaves a view that does not use the key unchanged', () => {
    expect(renameKeyInView(C4, 'billing', 'payments')).toBe(C4)
    const other: UmlSpec = { kind: 'class', classes: [{ id: 'api' }], relations: [] }
    expect(renameKeyInView(other, 'api', 'backend')).toBe(other)
  })

  it('given the kind of the element, rewrites only a view that links it', () => {
    // The box `api` is a container here: the model's system `api` is another thing.
    expect(renameKeyInView(C4, 'api', 'backend', 'system')).toBe(C4)
    expect(renameKeyInView(C4, 'api', 'backend', 'container')).toEqual(
      renameKeyInView(C4, 'api', 'backend'),
    )
    // Left alone, so the new key being taken in that view refuses nothing.
    expect(renameKeyInView(C4, 'api', 'orders', 'system')).toBe(C4)
    expect(() => renameKeyInView(C4, 'api', 'orders', 'container')).toThrow(
      expect.objectContaining({ code: 'key_in_use' }),
    )
    // A participant has no kind of the model: its id alone links it.
    expect(renameKeyInView(SEQUENCE, 'api', 'backend', 'system')).toEqual(
      renameKeyInView(SEQUENCE, 'api', 'backend'),
    )
  })

  it('refuses a key another box of the view already has, or that is not a key', () => {
    expect(() => renameKeyInView(C4, 'api', 'orders')).toThrow(ModelRenameError)
    expect(() => renameKeyInView(SEQUENCE, 'api', 'db')).toThrow(
      expect.objectContaining({ code: 'key_in_use', key: 'db' }),
    )
    expect(() => renameKeyInView(C4, 'api', 'back-end')).toThrow(
      expect.objectContaining({ code: 'invalid_key', key: 'back-end' }),
    )
  })
})
