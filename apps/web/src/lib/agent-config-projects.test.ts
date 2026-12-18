import { describe, expect, it } from 'vitest'

import { impactFor, pickable, toGenerate } from '@/lib/agent-config-projects'

const SHOP = { id: 1, name: 'Shop' }
const BLOG = { id: 2, name: 'Blog' }
const entry = (project: typeof SHOP | null, stale: boolean | null) => ({
  project,
  impact: stale === null ? null : { stale },
})

describe('impactFor', () => {
  it("is the project's own, whatever the others need", () => {
    const impacts = [entry(SHOP, false), entry(BLOG, true)]
    expect(impactFor(impacts, SHOP.id)).toBe(impacts[0])
    expect(impactFor(impacts, 9)).toBeUndefined()
  })

  it('without a project, is the only one there is, never a guess among several', () => {
    const alone = [entry(null, true)]
    expect(impactFor(alone, undefined)).toBe(alone[0])
    expect(impactFor([entry(SHOP, false), entry(BLOG, true)], undefined)).toBeUndefined()
  })
})

describe('toGenerate', () => {
  it('is the projects never generated or out of date, or all of them when none is', () => {
    const [fresh, stale, never] = [entry(SHOP, false), entry(BLOG, true), entry(BLOG, null)]
    expect(toGenerate([fresh, stale])).toEqual([stale])
    expect(toGenerate([fresh, never])).toEqual([never])
    expect(toGenerate([fresh, fresh])).toHaveLength(2)
  })
})

describe('pickable', () => {
  it('leaves out the conventions the project follows already', () => {
    const configs = [{ id: 5 }, { id: 6 }]
    expect(pickable(configs, 5)).toEqual([{ id: 6 }])
    expect(pickable(configs, null)).toEqual(configs)
  })
})
