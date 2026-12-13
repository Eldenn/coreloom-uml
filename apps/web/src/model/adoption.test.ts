import { describe, expect, it } from 'vitest'

import {
  type AdoptionCollisionRead,
  adoptionPending,
  type AdoptionView,
  collisionChoices,
  itemId,
  itemsLeft,
  linkBlockers,
  linkProblemText,
  renameSuggestion,
} from '@/model/adoption'

const view = (diagramId: number, title = `View ${String(diagramId)}`): AdoptionView => ({
  architectureId: 10 + diagramId,
  architectureTitle: 'Shop',
  diagramId,
  title,
})

describe('adoptionPending and itemsLeft', () => {
  it('shows the panel while an architecture is unlinked', () => {
    expect(adoptionPending({ architectures: [] })).toBe(false)
    expect(adoptionPending({ architectures: [{ id: 1, collisions: [] }] })).toBe(true)
  })

  it('counts the elements to create, the collisions and the invalid ids', () => {
    expect(
      itemsLeft({
        elements: [
          { key: 'api', inModel: false },
          { key: 'web', inModel: true },
        ],
        collisions: [{ key: 'db', variants: [] }],
        invalidIds: [{ id: 'my box' }, { id: '2fa' }],
        architectures: [],
      }),
    ).toBe(4)
  })
})

describe('linkBlockers', () => {
  it('lists each blocking key once, sorted', () => {
    expect(linkBlockers({ collisions: ['web', 'api', 'web'] })).toEqual(['api', 'web'])
    expect(linkBlockers({ collisions: [] })).toEqual([])
  })
})

describe('itemId', () => {
  it('tells apart the same id in two views, and two actions in one', () => {
    expect(itemId({ action: 'create', key: 'api' })).toBe('create:api:')
    expect(itemId({ action: 'create', key: 'api', diagramId: 3 })).not.toBe(
      itemId({ action: 'create', key: 'api', diagramId: 4 }),
    )
    expect(itemId({ action: 'link', key: 'api', diagramId: 3 })).not.toBe(
      itemId({ action: 'rename', key: 'api', diagramId: 3 }),
    )
  })
})

describe('collisionChoices', () => {
  it('offers create or rename in each view when the model has no element of the key', () => {
    const collision: AdoptionCollisionRead = {
      key: 'api',
      variants: [
        { kind: 'container', label: 'API', inModel: false, views: [view(1), view(2)] },
        { kind: 'system', label: 'Payments API', inModel: false, views: [view(3)] },
      ],
    }
    const choices = collisionChoices(collision)
    expect(choices.map((c) => [c.view.diagramId, c.actions])).toEqual([
      [1, ['create', 'rename']],
      [2, ['create', 'rename']],
      [3, ['create', 'rename']],
    ])
    expect(choices[2]?.variant.label).toBe('Payments API')
  })

  it('against the model: link a view of the same kind, rename any; the model offers nothing', () => {
    const collision: AdoptionCollisionRead = {
      key: 'api',
      variants: [
        { kind: 'container', label: 'API', inModel: true, views: [view(1)] },
        { kind: 'container', label: 'Backend', inModel: false, views: [view(2)] },
        { kind: 'system', label: 'API', inModel: false, views: [view(3)] },
      ],
    }
    expect(collisionChoices(collision).map((c) => [c.view.diagramId, c.actions])).toEqual([
      [2, ['link', 'rename']],
      [3, ['rename']],
    ])
  })
})

describe('renameSuggestion', () => {
  it('numbers the id when it is a key already taken', () => {
    expect(renameSuggestion('api', 'API', ['api', 'web'])).toBe('api2')
    expect(renameSuggestion('api', 'API', ['api', 'api2'])).toBe('api3')
  })

  it('makes a key of an id that cannot be one, else of the label', () => {
    expect(renameSuggestion('My box', 'Box', [])).toBe('my_box')
    expect(renameSuggestion('!!!', 'Payments API', [])).toBe('payments_api')
  })
})

describe('linkProblemText', () => {
  const t = {
    // Only the code this test reads; the others are never looked up.
    problems: { duplicate_key: 'Another element already has this key.' } as never,
    unreadableView: 'A view does not read.',
  }

  it('translates the model problems and the unreadable views, and keeps the API words otherwise', () => {
    expect(linkProblemText({ code: 'duplicate_key', message: 'x' }, t)).toBe(
      'Another element already has this key.',
    )
    expect(linkProblemText({ code: 'unreadable_view', message: 'x', diagramId: 3 }, t)).toBe(
      'A view does not read.',
    )
    expect(linkProblemText({ code: 'something_else', message: 'As said.' }, t)).toBe('As said.')
  })
})
