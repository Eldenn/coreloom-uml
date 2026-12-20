import { describe, expect, it } from 'vitest'

import {
  addRules,
  answeredAfter,
  defaultModules,
  droppedRules,
  orderedModules,
  passesAffordable,
  passesCost,
  rulesByModule,
  selectedModules,
  sessionRefusal,
  toggleModule,
} from './code-rules'

describe('a second search in the same page', () => {
  const all = [
    { key: 'a', name: 'A', readable: true },
    { key: 'b', name: 'B', readable: true },
    { key: 'c', name: 'C', readable: true },
  ]

  it('counts a module answered or passed over as read, never one the run stopped on', () => {
    let read = answeredAfter(new Set(), 'a', 'next')
    read = answeredAfter(read, 'b', 'skip')
    read = answeredAfter(read, 'c', 'stop')
    expect([...read]).toEqual(['a', 'b'])
  })

  it('leaves the modules read out of the default selection', () => {
    expect(selectedModules(all, null, 60, new Set(['a']))).toEqual(['b', 'c'])
    expect(selectedModules(all, null, 60, new Set(['a', 'b', 'c']))).toEqual([])
  })

  it('keeps an explicit choice, a module read included, within the passes left', () => {
    expect(selectedModules(all, ['c', 'a'], 60, new Set(['a']))).toEqual(['a', 'c'])
    expect(selectedModules(all, ['a', 'b', 'c'], 2, new Set())).toEqual(['a', 'b'])
    expect(selectedModules(all, ['a'], 0, new Set())).toEqual([])
  })
})

describe('passesAffordable', () => {
  const perCall = { inputTokens: 80_000, outputTokens: 4_000, usd: 0.3 }
  const tokens = { input: 0, cacheWrite: 0, output: 0 }

  it('counts the passes what is left of a priced cap allows at worst', () => {
    expect(passesAffordable({ capUsd: 5, capTokens: null, spentUsd: 0, tokens }, perCall)).toBe(16)
    expect(passesAffordable({ capUsd: 5, capTokens: null, spentUsd: 4.5, tokens }, perCall)).toBe(1)
    // An exact multiple is not lost to rounding.
    expect(passesAffordable({ capUsd: 0.9, capTokens: null, spentUsd: 0, tokens }, perCall)).toBe(3)
    expect(passesAffordable({ capUsd: 5, capTokens: null, spentUsd: 5.2, tokens }, perCall)).toBe(0)
  })

  it('counts in tokens for a provider with no price table', () => {
    const spent = { input: 100_000, cacheWrite: 0, output: 4_000 }
    expect(
      passesAffordable(
        { capUsd: null, capTokens: 2_000_000, spentUsd: 0, tokens: spent },
        { ...perCall, usd: null },
      ),
    ).toBe(22)
  })
})

describe('sessionRefusal', () => {
  it('names the map’s state, and nothing else', () => {
    for (const code of ['no_map', 'no_repository', 'no_commit', 'sandbox_unavailable'])
      expect(sessionRefusal(code)).toBe(code)
    expect(sessionRefusal('too_many_reviews')).toBeNull()
    expect(sessionRefusal(null)).toBeNull()
  })
})

const modules = [
  { key: 'domain:apps/api/app/projects', name: 'Projects', readable: true },
  { key: 'domain:apps/api/app/health', name: 'Health', readable: false },
  { key: 'domain:apps/api/app/webhooks', name: 'Webhooks', readable: true },
  { key: 'domain:apps/api/app/users', name: 'Users', readable: true },
]

const rule = (statement: string) => ({ statement })

describe('defaultModules', () => {
  it('picks every module with something to read, in the API’s order', () => {
    expect(defaultModules(modules, 60)).toEqual([
      'domain:apps/api/app/projects',
      'domain:apps/api/app/webhooks',
      'domain:apps/api/app/users',
    ])
  })

  it('picks no more than the passes one session makes', () => {
    expect(defaultModules(modules, 2)).toEqual([
      'domain:apps/api/app/projects',
      'domain:apps/api/app/webhooks',
    ])
    expect(defaultModules(modules, 0)).toEqual([])
  })
})

describe('toggleModule', () => {
  const projects = 'domain:apps/api/app/projects'
  const users = 'domain:apps/api/app/users'

  it('adds and removes a module, keeping the API’s order', () => {
    expect(toggleModule(modules, [users], { key: projects, on: true }, 60)).toEqual([
      projects,
      users,
    ])
    expect(toggleModule(modules, [projects, users], { key: projects, on: false }, 60)).toEqual([
      users,
    ])
  })

  it('never adds a module with nothing to read, an unknown key or one past the limit', () => {
    expect(toggleModule(modules, [], { key: 'domain:apps/api/app/health', on: true }, 60)).toEqual(
      [],
    )
    expect(toggleModule(modules, [], { key: 'domain:nowhere', on: true }, 60)).toEqual([])
    expect(toggleModule(modules, [projects], { key: users, on: true }, 1)).toEqual([projects])
  })
})

describe('orderedModules', () => {
  it('runs the modules picked in the API’s order, without those not to be read', () => {
    expect(
      orderedModules(modules, [
        'domain:apps/api/app/users',
        'domain:apps/api/app/health',
        'domain:apps/api/app/projects',
      ]),
    ).toEqual(['domain:apps/api/app/projects', 'domain:apps/api/app/users'])
  })
})

describe('passesCost', () => {
  const perCall = { inputTokens: 80_000, outputTokens: 4_000, usd: 0.3 }

  it('multiplies the bound of one pass by the modules picked', () => {
    expect(passesCost(perCall, 3)).toEqual({ usd: 0.9, tokens: 252_000 })
    expect(passesCost(perCall, 0)).toEqual({ usd: 0, tokens: 0 })
  })

  it('counts tokens only for a provider with no price table', () => {
    expect(passesCost({ ...perCall, usd: null }, 2)).toEqual({ usd: null, tokens: 168_000 })
  })
})

describe('addRules', () => {
  it('lists each rule once across modules, and counts the repeats', () => {
    const first = addRules([], new Set(), 'a', [rule('A project name is at most 120 characters.')])
    const second = addRules(first.listed, first.seen, 'b', [
      rule('A project name is at most 120 characters!'),
      rule('Only the owner can delete a webhook.'),
    ])
    expect(second.listed.map((item) => [item.moduleKey, item.proposal.statement])).toEqual([
      ['a', 'A project name is at most 120 characters.'],
      ['b', 'Only the owner can delete a webhook.'],
    ])
    expect(second.repeated).toBe(1)
  })

  it('does not list again a rule seen then dismissed or accepted', () => {
    const first = addRules([], new Set(), 'a', [rule('Only the owner can delete a webhook.')])
    // The owner dismissed it: it left the list, its statement stays seen.
    const again = addRules([], first.seen, 'b', [rule('only the owner can delete a webhook')])
    expect(again.listed).toEqual([])
    expect(again.repeated).toBe(1)
  })

  it('does not change the lists it was given', () => {
    const listed = addRules([], new Set(), 'a', [rule('One rule.')]).listed
    const seen = new Set(['one rule'])
    addRules(listed, seen, 'b', [rule('Another rule.')])
    expect(listed).toHaveLength(1)
    expect([...seen]).toEqual(['one rule'])
  })
})

describe('rulesByModule', () => {
  it('groups the rules in the order the modules are listed, a module gone since last', () => {
    const listed = [
      { key: 'x', moduleKey: 'domain:gone', proposal: rule('X.') },
      { key: 'u', moduleKey: 'domain:apps/api/app/users', proposal: rule('U.') },
      { key: 'p', moduleKey: 'domain:apps/api/app/projects', proposal: rule('P.') },
      { key: 'q', moduleKey: 'domain:apps/api/app/projects', proposal: rule('Q.') },
    ]
    expect(
      rulesByModule(listed, modules).map((group) => [
        group.name,
        group.rules.map((item) => item.key),
      ]),
    ).toEqual([
      ['Projects', ['p', 'q']],
      ['Users', ['u']],
      ['domain:gone', ['x']],
    ])
  })
})

describe('droppedRules', () => {
  it('adds every reason a rule was left out, evidence apart', () => {
    expect(droppedRules({ invalid: 1, filtered: 2, unanchored: 3, duplicate: 4, extra: 5 })).toBe(
      15,
    )
  })
})
