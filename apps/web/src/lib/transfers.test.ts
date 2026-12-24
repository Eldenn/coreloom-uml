import { describe, expect, it, vi } from 'vitest'

import { type Bundle, followedConfigs, pickAll, pickBundle, readBundleFile } from '@/lib/transfers'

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
  workflowTemplates: [{ name: 'Feature' }, { name: 'Hotfix' }],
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

  it('keeps only the workflow templates ticked', () => {
    const one = { ...pickAll(bundle, false), workflowTemplates: [false, true] }
    expect(pickBundle(bundle, one).workflowTemplates.map(({ name }) => name)).toEqual(['Hotfix'])
    expect(pickBundle(bundle, pickAll(bundle)).workflowTemplates).toHaveLength(2)
  })
})

describe('readBundleFile', () => {
  const older = { format: 'coreloom-uml-export', projects: [], architectures: [], agentConfigs: [] }
  const read = (value: unknown) => readBundleFile(new File([JSON.stringify(value)], 'export.json'))

  it('reads a file from before workflow templates were exported as holding none', async () => {
    expect(await read(older)).toEqual({ ...older, workflowTemplates: [] })
  })

  it('refuses lists that are not lists', async () => {
    expect(await read({ ...older, workflowTemplates: 'none' })).toBeNull()
    expect(await read({ ...older, workflowTemplates: null })).toBeNull()
    expect(await read({ ...older, projects: undefined })).toBeNull()
  })
})
