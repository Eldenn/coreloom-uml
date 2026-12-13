import type { UmlSpec } from '@coreloom-uml/uml'
import { describe, expect, it } from 'vitest'

import { linkedElementOf } from '@/model/linked-elements'

const elements = [
  { id: 1, key: 'api', kind: 'container' as const },
  { id: 2, key: 'shop', kind: 'system' as const },
  { id: 3, key: 'client', kind: 'person' as const },
]

const view: UmlSpec = {
  kind: 'c4',
  level: 'container',
  elements: [
    { id: 'api', kind: 'container', label: 'API' },
    // Drawn as a system while the model holds a person: not linked.
    { id: 'client', kind: 'system', label: 'Client' },
    { id: 'cache', kind: 'container', label: 'Cache' },
  ],
  boundaries: [{ id: 'shop', kind: 'system', label: 'Shop' }],
  relations: [],
}

describe('linkedElementOf', () => {
  it('names the model element behind a linked box or frame', () => {
    expect(linkedElementOf('api', view, elements)).toBe(1)
    expect(linkedElementOf('shop', view, elements)).toBe(2)
  })

  it('leaves a box that is not a key, or drawn as another kind, unlinked', () => {
    expect(linkedElementOf('cache', view, elements)).toBeNull()
    expect(linkedElementOf('client', view, elements)).toBeNull()
  })

  it('links a sequence participant whose id is a key', () => {
    const sequence: UmlSpec = {
      kind: 'sequence',
      participants: [{ id: 'client' }, { id: 'bank' }],
      steps: [],
    }
    expect(linkedElementOf('client', sequence, elements)).toBe(3)
    expect(linkedElementOf('bank', sequence, elements)).toBeNull()
  })

  it('links nothing in an empty view', () => {
    expect(linkedElementOf('api', null, elements)).toBeNull()
  })
})
