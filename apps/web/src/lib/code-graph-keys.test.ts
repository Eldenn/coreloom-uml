import { describe, expect, it } from 'vitest'

import { codeGraphKeys, isGraphNodeKey } from '@/lib/code-graph-keys'
import { codeMapKeys } from '@/lib/code-map-keys'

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
