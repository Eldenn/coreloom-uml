import { describe, expect, it } from 'vitest'

import {
  defaultModules,
  orderedModules,
  passesCost,
  rulesByModule,
  selectedModules,
  startRefusal,
  toggleModule,
} from './code-rules'

describe('selectedModules', () => {
  const all = [
    { key: 'a', name: 'A', readable: true },
    { key: 'b', name: 'B', readable: true },
    { key: 'c', name: 'C', readable: true },
  ]

  it('picks every readable module until the owner picks', () => {
    expect(selectedModules(all, null, 60)).toEqual(['a', 'b', 'c'])
    expect(selectedModules(all, null, 2)).toEqual(['a', 'b'])
  })

  it('keeps an explicit choice in the API’s order, within what one run reads', () => {
    expect(selectedModules(all, ['c', 'a'], 60)).toEqual(['a', 'c'])
    expect(selectedModules(all, ['a', 'b', 'c'], 2)).toEqual(['a', 'b'])
    expect(selectedModules(all, [], 60)).toEqual([])
  })
})

describe('startRefusal', () => {
  it('names the refusals the screen has a sentence for, and nothing else', () => {
    for (const code of [
      'run_in_progress',
      'proposals_full',
      'cap_below_call',
      'no_map',
      'no_repository',
      'no_commit',
      'nothing_to_judge',
    ])
      expect(startRefusal(code)).toBe(code)
    expect(startRefusal('too_many_reviews')).toBeNull()
    expect(startRefusal(undefined)).toBeNull()
  })
})

const modules = [
  { key: 'domain:apps/api/app/projects', name: 'Projects', readable: true },
  { key: 'domain:apps/api/app/health', name: 'Health', readable: false },
  { key: 'domain:apps/api/app/webhooks', name: 'Webhooks', readable: true },
  { key: 'domain:apps/api/app/users', name: 'Users', readable: true },
]

describe('defaultModules', () => {
  it('picks every module with something to read, in the API’s order', () => {
    expect(defaultModules(modules, 60)).toEqual([
      'domain:apps/api/app/projects',
      'domain:apps/api/app/webhooks',
      'domain:apps/api/app/users',
    ])
  })

  it('picks no more than the modules one run reads', () => {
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

describe('rulesByModule', () => {
  it('groups the rules in the order the modules are listed, a module gone since last', () => {
    const listed = [
      { id: 'x', moduleKey: 'domain:gone' },
      { id: 'u', moduleKey: 'domain:apps/api/app/users' },
      { id: 'p', moduleKey: 'domain:apps/api/app/projects' },
      { id: 'q', moduleKey: 'domain:apps/api/app/projects' },
    ]
    expect(
      rulesByModule(listed, modules).map((group) => [
        group.name,
        group.rules.map((item) => item.id),
      ]),
    ).toEqual([
      ['Projects', ['p', 'q']],
      ['Users', ['u']],
      ['domain:gone', ['x']],
    ])
  })
})
