import { describe, expect, it, vi } from 'vitest'

import { type Bundle, followedConfigs, pickAll, pickBundle } from '@/lib/transfers'

vi.mock('@/lib/client', () => ({ client: {} }))

const bundle = {
  projects: [
    { name: 'Shop', agentConfigRef: 5 },
    { name: 'Blog', agentConfigRef: null },
  ],
  architectures: [],
  agentConfigs: [
    { ref: 4, name: 'Loose' },
    { ref: 5, name: 'Shared' },
  ],
} as unknown as Bundle

describe('pickBundle', () => {
  it('keeps the conventions a kept project follows, ticked or not', () => {
    const none = pickAll(bundle, false)
    const shop = { ...none, projects: [true, false] }
    expect(followedConfigs(bundle, shop)).toEqual([false, true])
    expect(pickBundle(bundle, shop).agentConfigs.map((config) => config.name)).toEqual(['Shared'])
  })

  it('leaves them out with the project that follows them', () => {
    const blog = { ...pickAll(bundle, false), projects: [false, true] }
    expect(pickBundle(bundle, blog).agentConfigs).toEqual([])
  })
})
