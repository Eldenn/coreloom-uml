import { describe, expect, it } from 'vitest'

import {
  CODE_SOURCE_RANGE_MAX,
  CODE_TEXT_BATCH,
  type CodeGraphLevel,
  type CodeGraphOverview,
  type CodeGraphProcessStep,
  type CodeGraphText,
  type CodeGraphTexts,
  drawnCodeGraph,
  firstWindow,
  githubFileUrl,
  KEPT_POSITIONS_MAX,
  LINES_BEFORE,
  markedLines,
  mergePositions,
  nextWindow,
  nodeFolder,
  readPositions,
  stepTree,
  textBatches,
  textsByKey,
} from '@/lib/code-graph-view'

const overview: CodeGraphOverview = {
  codeMapId: 1,
  nodes: [
    { key: 'app:apps/api', kind: 'application', name: 'api' },
    { key: 'system:postgres', kind: 'store', name: 'Postgres' },
    {
      key: 'domain:apps/api/app/projects',
      kind: 'domain',
      name: 'projects',
      parent: 'app:apps/api',
    },
  ],
  edges: [{ from: 'app:apps/api', to: 'system:postgres', kind: 'stores', count: 3 }],
  truncated: false,
}

const level: CodeGraphLevel = {
  element: null,
  codeMapId: 1,
  node: {
    key: 'domain:apps/api/app/projects',
    kind: 'domain',
    name: 'projects',
    parent: 'app:apps/api',
  },
  children: [
    {
      key: 'table:apps/api projects',
      kind: 'entity',
      name: 'projects',
      parent: 'domain:apps/api/app/projects',
    },
  ],
  processes: [
    {
      key: 'route:apps/api GET /projects',
      kind: 'route',
      name: 'ProjectsController.index',
      route: { method: 'GET', path: '/projects' },
      steps: [{ key: 'a', name: 'index', depth: 0 }],
      stepOrder: 'key',
    },
  ],
  edges: [
    { from: 'app:apps/api', to: 'system:postgres', kind: 'stores', count: 3 },
    {
      from: 'domain:apps/api/app/projects',
      to: 'system:postgres',
      kind: 'stores',
      count: 1,
    },
  ],
  truncated: true,
}

function text(over: Partial<CodeGraphText>): CodeGraphText {
  return {
    id: 1,
    kind: 'module',
    key: 'domain:apps/api/app/projects',
    name: 'Projects',
    sentence: 'Keeps the projects.',
    origin: 'model',
    stale: false,
    provider: null,
    updatedAt: '2026-12-18T00:00:00.000Z',
    ...over,
  }
}

describe('drawnCodeGraph', () => {
  it('draws the overview, then an opened level inside its node, each node and edge once', () => {
    const graph = drawnCodeGraph(overview, [level], new Map())
    expect(graph.nodes.map((node) => [node.key, node.kind, node.parent])).toEqual([
      ['app:apps/api', 'app', undefined],
      ['system:postgres', 'store', undefined],
      ['domain:apps/api/app/projects', 'domain', 'app:apps/api'],
      ['table:apps/api projects', 'entity', 'domain:apps/api/app/projects'],
      ['route:apps/api GET /projects', 'route', 'domain:apps/api/app/projects'],
    ])
    expect(graph.edges).toHaveLength(2)
    expect(graph.truncated).toBe(true)
    expect(graph.entries.get('route:apps/api GET /projects')?.process?.route?.path).toBe(
      '/projects',
    )
  })

  it('names a node by its text, as given, and describes it with the sentence', () => {
    const sentence = '**Not bold** <b>nor a tag</b> https://example.com'
    const graph = drawnCodeGraph(overview, [], textsByKey([text({ name: 'Projects', sentence })]))
    const node = graph.nodes.find((n) => n.key === 'domain:apps/api/app/projects')
    expect(node?.label).toBe('Projects')
    expect(node?.description).toBe(sentence)
  })

  it('draws a node whose parent no answer holds at the top', () => {
    const lone: CodeGraphOverview = {
      ...overview,
      nodes: [{ key: 'domain:x', kind: 'domain', name: 'x', parent: 'app:gone' }],
      edges: [],
    }
    expect(drawnCodeGraph(lone, [], new Map()).nodes[0]?.parent).toBeUndefined()
  })
})

describe('stepTree', () => {
  it('nests each step under the one before it that is one level up', () => {
    const steps: CodeGraphProcessStep[] = [
      { key: 'a', name: 'a', depth: 0 },
      { key: 'b', name: 'b', depth: 1 },
      { key: 'c', name: 'c', depth: 2 },
      { key: 'd', name: 'd', depth: 1 },
    ]
    const tree = stepTree(steps)
    expect(tree).toHaveLength(1)
    expect(tree[0]?.children.map((child) => child.step.key)).toEqual(['b', 'd'])
    expect(tree[0]?.children[0]?.children.map((child) => child.step.key)).toEqual(['c'])
  })
})

describe('textBatches', () => {
  it('sends only what is missing and what the model wrote that went stale, within the limits', () => {
    const texts: CodeGraphTexts = {
      codeMapId: 1,
      texts: [
        text({ key: 'domain:fresh' }),
        text({ key: 'domain:stale', stale: true }),
        text({ key: 'domain:owner', stale: true, origin: 'owner' }),
        text({ key: 'route:stale', kind: 'process', stale: true }),
      ],
      missing: {
        modules: Array.from({ length: 12 }, (_, i) => `domain:m${String(i)}`),
        processes: ['route:missing'],
      },
    }
    const batches = textBatches(texts)
    expect(batches).toHaveLength(2)
    expect(batches[0]?.modules).toHaveLength(CODE_TEXT_BATCH.modules)
    expect(batches[1]?.modules).toEqual(['domain:stale'])
    expect(batches[0]?.processes).toEqual(['route:missing', 'route:stale'])
    expect(batches[1]?.processes).toEqual([])
    const sent = batches.flatMap((batch) => batch.modules)
    expect(sent).not.toContain('domain:fresh')
    expect(sent).not.toContain('domain:owner')
  })

  it('has no batch when nothing is missing or stale', () => {
    expect(
      textBatches({ codeMapId: 1, texts: [text({})], missing: { modules: [], processes: [] } }),
    ).toEqual([])
  })
})

describe('githubFileUrl', () => {
  const sha = 'a'.repeat(40)

  it('builds the file at the commit, with its line', () => {
    expect(
      githubFileUrl('https://github.com/Eldenn/coreloom-uml.git', sha, 'apps/api/x y.ts', 12),
    ).toBe(`https://github.com/Eldenn/coreloom-uml/blob/${sha}/apps/api/x%20y.ts#L12`)
  })

  it('builds nothing for another host, no commit or a path that climbs', () => {
    expect(githubFileUrl('https://gitlab.com/a/b', sha, 'x.ts')).toBeNull()
    expect(githubFileUrl('https://github.com.evil.com/a/b', sha, 'x.ts')).toBeNull()
    expect(githubFileUrl('https://github.com/a/b', null, 'x.ts')).toBeNull()
    expect(githubFileUrl('https://github.com/a/b', 'main', 'x.ts')).toBeNull()
    expect(githubFileUrl(null, sha, 'x.ts')).toBeNull()
    expect(githubFileUrl('https://github.com/a/b', sha, '../x.ts')).toBeNull()
  })
})

describe('code windows', () => {
  it('starts around the node’s line, else at the file’s first lines', () => {
    expect(firstWindow({ path: 'a.ts', line: 48 })).toEqual({ from: 38, to: 237 })
    expect(firstWindow({ path: 'a.ts', line: 3 })).toEqual({ from: 1, to: 200 })
    expect(firstWindow({ path: 'a.ts' })).toEqual({ from: 1, to: CODE_SOURCE_RANGE_MAX })
  })

  it('reads a range to mark whole when it fits in one read, and marks its lines', () => {
    expect(firstWindow({ path: 'a.ts', line: 48, toLine: 60 })).toEqual({ from: 38, to: 237 })
    expect(firstWindow({ path: 'a.ts', line: 48, toLine: 400 })).toEqual({ from: 38, to: 400 })
    expect(firstWindow({ path: 'a.ts', line: 48, toLine: 9000 })).toEqual({
      from: 38,
      to: 38 + CODE_SOURCE_RANGE_MAX - 1,
    })
    expect(markedLines({ path: 'a.ts', line: 4, toLine: 6 })).toEqual([4, 5, 6])
    expect(markedLines({ path: 'a.ts', line: 4 })).toEqual([4])
    expect(markedLines({ path: 'a.ts', line: 4, toLine: 2 })).toEqual([4])
    expect(markedLines({ path: 'a.ts' })).toEqual([])
    expect(markedLines({ path: 'a.ts', line: 1, toLine: 9000 })).toHaveLength(CODE_SOURCE_RANGE_MAX)
    // Cut where the window read ends (it starts LINES_BEFORE above the line), never past it.
    const late = { path: 'a.ts', line: 20, toLine: 9000 }
    expect(markedLines(late).at(-1)).toBe(firstWindow(late).to)
    expect(markedLines(late)).toHaveLength(CODE_SOURCE_RANGE_MAX - LINES_BEFORE)
  })

  it('reads the lines just before or after, never those already shown', () => {
    const shown = { from: 38, to: 237 }
    expect(nextWindow(shown, 200, 1000, 'after')).toEqual({ from: 238, to: 437 })
    // Near the top: what is left above, not a full window that would read lines again.
    expect(nextWindow(shown, 200, 1000, 'before')).toEqual({ from: 1, to: 37 })
    expect(nextWindow({ from: 1, to: 200 }, 200, 1000, 'before')).toBeNull()
  })

  it('asks for the size that was asked for, even after a short answer, within the file', () => {
    // The answer held 3 lines of a 60-line file: the next range is not 3 lines long.
    expect(nextWindow({ from: 2, to: 4 }, 200, 60, 'after')).toEqual({ from: 5, to: 60 })
    expect(nextWindow({ from: 2, to: 60 }, 200, 60, 'after')).toBeNull()
  })
})

describe('positions', () => {
  it('keeps a `__proto__` key as a key, never as the prototype', () => {
    const read = readPositions('{"__proto__":{"x":1,"y":2},"constructor":{"x":3,"y":4}}')
    expect(Object.getPrototypeOf(read)).toBeNull()
    expect(Object.keys(read)).toEqual(['__proto__', 'constructor'])
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined()
  })

  it('reads only points, and drops what does not parse', () => {
    expect(readPositions('{"a":{"x":1,"y":2},"b":{"x":"1"},"c":null}')).toEqual({
      a: { x: 1, y: 2 },
    })
    expect(readPositions('not json')).toEqual({})
    expect(readPositions('[1]')).toEqual({})
  })

  it('keeps the newest positions within the bound', () => {
    const kept = Object.fromEntries(
      Array.from({ length: KEPT_POSITIONS_MAX }, (_, i) => [`k${String(i)}`, { x: i, y: i }]),
    )
    const merged = mergePositions(kept, { k0: { x: -1, y: -1 }, fresh: { x: 5, y: 5 } })
    expect(Object.keys(merged)).toHaveLength(KEPT_POSITIONS_MAX)
    expect(merged.k0).toEqual({ x: -1, y: -1 })
    expect(merged.fresh).toEqual({ x: 5, y: 5 })
    expect(merged.k1).toBeUndefined()
  })
})

describe('nodeFolder', () => {
  it('reads the folder of an application, a library, a domain or a module, written without a slash', () => {
    for (const kind of ['application', 'library', 'domain', 'module'])
      expect(nodeFolder({ kind, path: 'apps/api/app/account' })).toBe('apps/api/app/account')
  })

  it('leaves the file of an entity to the code panel, and reads a path ending in a slash as a folder', () => {
    expect(nodeFolder({ kind: 'entity', path: 'apps/api/app/users/models/user.ts' })).toBeNull()
    expect(nodeFolder({ kind: 'entity', path: 'apps/api/app/users/' })).toBe('apps/api/app/users/')
    expect(nodeFolder({ kind: 'store' })).toBeNull()
  })
})
