import { describe, expect, it, vi } from 'vitest'

// The client reads the deployment's settings on `window` when it loads; Node has no `window`.
vi.hoisted(() => {
  vi.stubGlobal('window', {})
})

const { codeGraphKeys, isGraphNodeKey } = await import('@/lib/code-graph')
const { codeMapKeys } = await import('@/lib/code-maps')

describe('isGraphNodeKey', () => {
  it('matches an opened node of any map', () => {
    expect(isGraphNodeKey(codeGraphKeys.level(3, 'domain:apps/api/app/projects'))).toBe(true)
    expect(isGraphNodeKey(codeGraphKeys.level(4, 'app:apps/api'))).toBe(true)
    expect(isGraphNodeKey(codeGraphKeys.level(4, ''))).toBe(true)
  })

  it('leaves out every other read of a map', () => {
    expect(isGraphNodeKey(codeGraphKeys.graph(3))).toBe(false)
    expect(isGraphNodeKey(codeGraphKeys.texts(3))).toBe(false)
    expect(isGraphNodeKey(codeGraphKeys.source(3, 'a.ts', 1, 2))).toBe(false)
    expect(isGraphNodeKey(codeMapKeys.detail(3))).toBe(false)
    expect(isGraphNodeKey(codeMapKeys.processes(3))).toBe(false)
    expect(isGraphNodeKey(['model', 3, 'graph', 'node', 'x'])).toBe(false)
  })
})
