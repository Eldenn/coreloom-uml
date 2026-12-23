import { describe, expect, it } from 'vitest'

import {
  checkedState,
  designSearchSchema,
  filterDecisions,
  filterRequirements,
  filterRules,
  keepVisible,
  matchesText,
  needsHandling,
  openFirst,
  overRoom,
  reviewCount,
  roomLeft,
  toggleRange,
  verdictStates,
  visibleDesignView,
} from './design-views'

const requirement = (
  id: number,
  statement: string,
  more: Partial<Parameters<typeof filterRequirements>[0][number]> = {},
) => ({
  id,
  statement,
  measure: null,
  category: 'functional' as const,
  priority: 'must' as const,
  ...more,
})

const rule = (
  id: number,
  statement: string,
  more: Partial<Parameters<typeof filterRules>[0][number]> = {},
) => ({
  id,
  statement,
  moduleKey: 'domain:apps/api/app/projects',
  category: 'functional' as const,
  priority: 'must' as const,
  evidence: [{ path: 'apps/api/app/projects/input.ts' }],
  ...more,
})

const verdict = (
  requirementId: number,
  value: 'met' | 'partial' | 'not_met' | 'undecidable',
  more: { stale?: boolean; resolution?: 'open' | 'done' | 'dismissed' } = {},
) => ({ requirementId, verdict: value, stale: false, resolution: 'open' as const, ...more })

const ids = (items: readonly { id: number }[]) => items.map((item) => item.id)

describe('the address of the Design tab', () => {
  it('keeps what it knows', () => {
    const search = {
      list: 'rules',
      q: 'owner',
      category: 'security',
      priority: 'must',
      status: 'accepted',
      verdict: 'not_met',
      module: 'domain:apps/api/app/projects',
      item: 12,
      handled: true,
    }
    expect(designSearchSchema.parse(search)).toEqual(search)
  })

  it('drops what it does not know, without failing', () => {
    const search = {
      list: 'nothing',
      category: 7,
      priority: 'x',
      verdict: 'x',
      item: -1,
      status: 0,
    }
    expect(designSearchSchema.parse(search)).toEqual({})
  })

  it('reads a search made of digits, which the router parses as a number', () => {
    expect(designSearchSchema.parse({ q: 500 })).toEqual({ q: '500' })
  })

  it('opens Requirements by default, and in place of a view that is off', () => {
    expect(visibleDesignView(undefined, { rules: true })).toBe('requirements')
    expect(visibleDesignView('rules', { rules: false })).toBe('requirements')
    expect(visibleDesignView('rules', { rules: true })).toBe('rules')
    expect(visibleDesignView('review', { rules: false })).toBe('review')
  })
})

describe('matchesText', () => {
  it('ignores accents and capitals, both ways', () => {
    expect(matchesText('propriete', 'Propriété du projet')).toBe(true)
    expect(matchesText('PROPRIÉTÉ', 'la propriete')).toBe(true)
  })

  it('wants every word, in any text and any order', () => {
    expect(matchesText('projet  propriete', 'Propriété', 'du projet')).toBe(true)
    expect(matchesText('projet facture', 'Propriété du projet')).toBe(false)
  })

  it('takes a typed apostrophe for a typographic one', () => {
    expect(matchesText("l'api", 'L’API répond')).toBe(true)
  })

  it('matches everything when nothing is typed', () => {
    expect(matchesText('  ', 'anything')).toBe(true)
  })
})

describe('filterRequirements', () => {
  const items = [
    requirement(1, 'Only the owner changes a project.', { category: 'security' }),
    requirement(2, 'The editor opens fast.', { measure: 'p95 < 1 s', priority: 'should' }),
    requirement(3, 'A name has 120 characters at most.'),
  ]
  const states = verdictStates([verdict(1, 'not_met'), verdict(2, 'met', { stale: true })])

  it('searches the statement and the measure, in the order given', () => {
    expect(ids(filterRequirements(items, { q: 'p95' }, states))).toEqual([2])
    expect(ids(filterRequirements(items, { q: 'ch' }, states))).toEqual([1, 3])
    expect(ids(filterRequirements(items, {}, states))).toEqual([1, 2, 3])
  })

  it('filters on category, priority and verdict together', () => {
    expect(ids(filterRequirements(items, { category: 'security' }, states))).toEqual([1])
    expect(ids(filterRequirements(items, { priority: 'must' }, states))).toEqual([1, 3])
    expect(ids(filterRequirements(items, { verdict: 'not_met' }, states))).toEqual([1])
    expect(ids(filterRequirements(items, { verdict: 'stale' }, states))).toEqual([2])
    expect(ids(filterRequirements(items, { verdict: 'met' }, states))).toEqual([])
    expect(ids(filterRequirements(items, { verdict: 'unjudged' }, states))).toEqual([3])
    expect(ids(filterRequirements(items, { priority: 'should', q: 'owner' }, states))).toEqual([])
  })

  it('ignores a verdict asked in the address while verdicts are off', () => {
    expect(ids(filterRequirements(items, { verdict: 'met' }, null))).toEqual([1, 2, 3])
  })
})

describe('filterDecisions', () => {
  const items = [
    { id: 1, title: 'How are mails sent?', status: 'accepted' as const },
    { id: 2, title: 'Où vit la propriété ?', status: 'proposed' as const },
  ]

  it('searches the title and filters on the status', () => {
    expect(ids(filterDecisions(items, { q: 'propriete' }))).toEqual([2])
    expect(ids(filterDecisions(items, { status: 'accepted' }))).toEqual([1])
    expect(ids(filterDecisions(items, {}))).toEqual([1, 2])
  })
})

describe('filterRules', () => {
  const items = [
    rule(1, 'A name is short.'),
    rule(2, 'A URL uses https.', {
      moduleKey: 'domain:apps/api/app/webhooks',
      evidence: [{ path: 'apps/api/app/webhooks/url.ts' }],
      category: 'security',
      priority: 'should',
    }),
  ]

  it('searches the statement and the paths of the evidence', () => {
    expect(ids(filterRules(items, { q: 'https' }))).toEqual([2])
    expect(ids(filterRules(items, { q: 'projects/input' }))).toEqual([1])
  })

  it('filters on module, category and priority', () => {
    expect(ids(filterRules(items, { module: 'domain:apps/api/app/webhooks' }))).toEqual([2])
    expect(ids(filterRules(items, { category: 'functional' }))).toEqual([1])
    expect(ids(filterRules(items, { priority: 'should' }))).toEqual([2])
  })

  it('answers nothing for a module that no longer exists', () => {
    expect(filterRules(items, { module: 'domain:gone' })).toEqual([])
  })
})

describe('the selection', () => {
  it('drops what is no longer shown', () => {
    expect([...keepVisible(new Set([1, 2, 3]), [2, 3, 4])]).toEqual([2, 3])
  })

  it('takes the range shown between two rows, whichever comes first', () => {
    // Filtered: 3 is hidden, so it is not taken.
    const visible = [5, 1, 4, 2]
    expect([...toggleRange(new Set(), visible, { from: 1, to: 2 }, true)].sort()).toEqual([1, 2, 4])
    expect([...toggleRange(new Set(), visible, { from: 2, to: 1 }, true)].sort()).toEqual([1, 2, 4])
    expect([...toggleRange(new Set([5, 1, 4, 2]), visible, { from: 5, to: 4 }, false)]).toEqual([2])
  })

  it('takes one row alone when there is no start, or when it is hidden', () => {
    expect([...toggleRange(new Set([9]), [1, 2, 3], { from: null, to: 2 }, true)]).toEqual([9, 2])
    expect([...toggleRange(new Set(), [1, 2, 3], { from: 7, to: 2 }, true)]).toEqual([2])
  })

  it('leaves the set it was given as it was', () => {
    const selected = new Set([1])
    toggleRange(selected, [1, 2], { from: 1, to: 2 }, true)
    expect([...selected]).toEqual([1])
  })
})

describe('the room left', () => {
  it('is never below zero', () => {
    expect(roomLeft(485, 500)).toBe(15)
    expect(roomLeft(510, 500)).toBe(0)
  })

  it('says how many to deselect', () => {
    expect(overRoom(20, 15)).toBe(5)
    expect(overRoom(15, 15)).toBe(0)
    expect(overRoom(0, 0)).toBe(0)
  })
})

describe('reviewCount', () => {
  it('counts what is open: verdicts not met or stale, and findings', () => {
    const verdicts = [
      verdict(1, 'met'),
      verdict(2, 'met', { stale: true }),
      verdict(3, 'not_met'),
      verdict(4, 'not_met', { resolution: 'dismissed' }),
      verdict(5, 'partial', { resolution: 'done' }),
      verdict(6, 'undecidable'),
    ]
    const findings = [{ resolution: 'open' as const }, { resolution: 'dismissed' as const }]
    expect(reviewCount(verdicts, findings)).toBe(4)
  })
})

describe('what the Review view holds', () => {
  const verdict = (value: 'met' | 'not_met', stale = false) => ({ verdict: value, stale })

  it('keeps every verdict but a current "met"', () => {
    expect(needsHandling(verdict('met'))).toBe(false)
    expect(needsHandling(verdict('met', true))).toBe(true)
    expect(needsHandling(verdict('not_met'))).toBe(true)
  })

  it('shows the open ones, then those handled only when asked for, each in its order', () => {
    const items = [
      { id: 1, resolution: 'dismissed' as const },
      { id: 2, resolution: 'open' as const },
      { id: 3, resolution: 'done' as const },
      { id: 4, resolution: 'open' as const },
    ]
    expect(openFirst(items, false).map((item) => item.id)).toEqual([2, 4])
    expect(openFirst(items, true).map((item) => item.id)).toEqual([2, 4, 3, 1])
  })
})

describe('checkedState', () => {
  it('is mixed when some are selected, and never on for an empty group', () => {
    expect(checkedState([1, 2], new Set([3]))).toBe(false)
    expect(checkedState([1, 2], new Set([2, 3]))).toBe('indeterminate')
    expect(checkedState([1, 2], new Set([1, 2]))).toBe(true)
    expect(checkedState([], new Set([1]))).toBe(false)
  })
})
