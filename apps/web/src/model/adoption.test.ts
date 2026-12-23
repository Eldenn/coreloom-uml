import { describe, expect, it } from 'vitest'

import {
  type AdoptionCollisionRead,
  adoptionErrorCode,
  adoptionPending,
  type AdoptionView,
  collisionChoices,
  differenceValueText,
  itemId,
  itemsLeft,
  linkBlockers,
  linkPreview,
  linkProblemText,
  missingParent,
  renameSuggestion,
  viewsById,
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

  it('counts the collisions and the invalid ids, not the elements the link creates', () => {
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
    ).toBe(3)
  })
})

describe('missingParent', () => {
  it('names the frame not in the model yet, and nothing otherwise', () => {
    expect(missingParent({ parentKey: 'shop' }, ['web'])).toBe('shop')
    expect(missingParent({ parentKey: 'shop' }, ['shop'])).toBeNull()
    expect(missingParent({}, [])).toBeNull()
  })
})

describe('linkPreview', () => {
  const inA = { ...view(1), architectureId: 1 }
  const inB = { ...view(2), architectureId: 2 }
  const adoption = {
    elements: [
      { key: 'api', inModel: false, views: [inA] },
      { key: 'web', inModel: true, views: [inA] },
      { key: 'db', inModel: false, views: [inB] },
    ],
    differences: [
      {
        key: 'web',
        values: [
          { value: 'React', inModel: true, views: [] },
          { value: 'Vue', inModel: false, views: [inA] },
        ],
      },
      { key: 'db', values: [{ value: 'Postgres', inModel: false, views: [inB] }] },
    ],
    unreadableViews: [inA, inB],
  }

  it('keeps what concerns the architecture linked only', () => {
    const preview = linkPreview(adoption, 1)
    expect(preview.toCreate.map((element) => element.key)).toEqual(['api'])
    expect(preview.differences.map((difference) => difference.key)).toEqual(['web'])
    expect(preview.unreadable).toEqual([inA])
  })

  const preview = (values: { value: string; inModel: boolean; views: AdoptionView[] }[]) =>
    linkPreview({ elements: [], differences: [{ key: 'db', values }], unreadableViews: [] }, 1)
      .differences

  it('keeps the model’s value and those drawn here, with the views of this architecture only', () => {
    expect(
      preview([
        { value: 'Postgres', inModel: true, views: [inB] },
        { value: 'MySQL', inModel: false, views: [inA, inB] },
        { value: 'SQLite', inModel: false, views: [inB] },
      ]),
    ).toEqual([
      {
        key: 'db',
        values: [
          { value: 'Postgres', inModel: true, views: [] },
          { value: 'MySQL', inModel: false, views: [inA] },
        ],
      },
    ])
  })

  it('drops a difference that is only one between architectures', () => {
    expect(
      preview([
        { value: 'Postgres', inModel: false, views: [inA] },
        { value: 'MySQL', inModel: false, views: [inB] },
      ]),
    ).toEqual([])
  })

  it('drops a difference where this architecture draws the model’s value', () => {
    expect(
      preview([
        { value: 'Postgres', inModel: true, views: [inA] },
        { value: 'MySQL', inModel: false, views: [inB] },
      ]),
    ).toEqual([])
  })
})

describe('viewsById', () => {
  it('collects every view the analysis names, once', () => {
    const views = viewsById({
      elements: [{ views: [view(1)] }],
      collisions: [
        { key: 'x', variants: [{ kind: 'system', label: 'X', inModel: false, views: [view(2)] }] },
      ],
      invalidIds: [{ views: [view(1)] }],
      differences: [{ values: [{ views: [view(3)] }] }],
      participants: [],
      unreadableViews: [view(4)],
    })
    expect([...views.keys()].sort()).toEqual([1, 2, 3, 4])
    expect(views.get(4)?.title).toBe('View 4')
  })
})

describe('differenceValueText', () => {
  const t = { noValue: 'none', yes: 'yes', no: 'no' }

  it('reads no value as "no" for external, and as none otherwise', () => {
    expect(differenceValueText(null, 'external', t)).toBe('no')
    expect(differenceValueText(null, 'technology', t)).toBe('none')
    expect(differenceValueText(true, 'external', t)).toBe('yes')
    expect(differenceValueText('Go', 'technology', t)).toBe('Go')
  })
})

describe('adoptionErrorCode', () => {
  it('reads an adoption code from a refusal body, and nothing else', () => {
    expect(adoptionErrorCode({ error: { code: 'parent_first', message: 'x' } })).toBe(
      'parent_first',
    )
    expect(adoptionErrorCode({ error: { code: 'in_use' } })).toBeNull()
    expect(adoptionErrorCode({ errors: [] })).toBeNull()
    expect(adoptionErrorCode(undefined)).toBeNull()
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
    // Only the codes this test reads; the others are never looked up.
    problems: {
      duplicate_key: 'Another element already has this key.',
      invalid_key: 'A key is not valid.',
    } as never,
    unreadableView: 'A view does not read.',
  }
  const views = new Map([[3, view(3, 'Context')]])

  it('names the key a model problem is about', () => {
    expect(linkProblemText({ code: 'invalid_key', message: 'x', key: '2fa' }, views, t)).toEqual({
      text: 'A key is not valid.',
      subject: '2fa',
      view: null,
    })
  })

  it('names a relation by its ends', () => {
    expect(
      linkProblemText(
        { code: 'duplicate_key', message: 'x', relation: { fromKey: 'web', toKey: 'api' } },
        views,
        t,
      ).subject,
    ).toBe('web → api')
  })

  it('names the view of an unreadable view, when the analysis knew it', () => {
    expect(
      linkProblemText({ code: 'unreadable_view', message: 'x', diagramId: 3 }, views, t),
    ).toEqual({ text: 'A view does not read.', subject: null, view: view(3, 'Context') })
    expect(
      linkProblemText({ code: 'unreadable_view', message: 'x', diagramId: 9 }, views, t).view,
    ).toBeNull()
  })

  it('keeps the API words for a code it does not know', () => {
    expect(linkProblemText({ code: 'something_else', message: 'As said.' }, views, t).text).toBe(
      'As said.',
    )
  })
})
