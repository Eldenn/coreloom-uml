import { describe, expect, it } from 'vitest'

import { afterLinkedSave, sameJson } from '@/lib/model-revision'

describe('sameJson', () => {
  it('ignores the order of object keys and undefined values', () => {
    expect(sameJson({ a: 1, b: [{ x: 1, y: 2 }] }, { b: [{ y: 2, x: 1 }], a: 1 })).toBe(true)
    expect(sameJson({ a: 1, b: undefined }, { a: 1 })).toBe(true)
  })

  it('tells different values and array orders apart', () => {
    expect(sameJson({ a: 1 }, { a: 2 })).toBe(false)
    expect(sameJson([1, 2], [2, 1])).toBe(false)
    expect(sameJson({ a: null }, { a: 'null' })).toBe(false)
  })
})

describe('afterLinkedSave', () => {
  const sent = { kind: 'c4', elements: [{ id: 'api', kind: 'container', label: 'API' }] }

  it('rebases on the answered revision when the answer is what was sent', () => {
    const answered = {
      content: { elements: [{ label: 'API', kind: 'container', id: 'api' }], kind: 'c4' },
      modelRevision: 7,
    }
    expect(afterLinkedSave({ sent, answered, newerPending: true })).toEqual({
      action: 'rebase',
      base: 7,
    })
  })

  it('reloads the answer when the model kept a newer name and nothing waits', () => {
    const answered = {
      content: { kind: 'c4', elements: [{ id: 'api', kind: 'container', label: 'Backend' }] },
      modelRevision: 8,
    }
    expect(afterLinkedSave({ sent, answered, newerPending: false })).toEqual({ action: 'reload' })
  })

  it('keeps the older revision for a change made on the older names', () => {
    const answered = {
      content: { kind: 'c4', elements: [{ id: 'api', kind: 'container', label: 'Backend' }] },
      modelRevision: 8,
    }
    expect(afterLinkedSave({ sent, answered, newerPending: true })).toEqual({ action: 'keep' })
  })
})
