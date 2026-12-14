import { describe, expect, it } from 'vitest'

import {
  ARCHITECTURE_GRAPH_LIMITS,
  type ArchitectureGraph,
  appRole,
  buildArchitectureGraph,
  type GraphProcess,
  parseArchitectureGraph,
  SYSTEM_KEY_PREFIX,
} from './code-graph-levels.ts'
import type { CodeMap } from './code-map.ts'
import { coreloomMap, fixtureMap, syntheticMap } from './test-fixtures.ts'

const coreloom = buildArchitectureGraph(coreloomMap())

function node(graph: ArchitectureGraph, key: string) {
  return graph.nodes.find((item) => item.key === key)
}

function kindsOf(graph: ArchitectureGraph, kind: string): string[] {
  return graph.nodes.filter((item) => item.kind === kind).map((item) => item.key)
}

function edge(graph: ArchitectureGraph, from: string, to: string) {
  return graph.edges.find((item) => item.from === from && item.to === to)
}

function processesOf(graph: ArchitectureGraph, parent: string): GraphProcess[] {
  return graph.processes.filter((process) => process.parent === parent)
}

/** The tree as `depth name` lines, to read and compare. */
function tree(process: GraphProcess): string[] {
  return process.steps.map((step) => `${'  '.repeat(step.depth)}${step.name}`)
}

describe('buildArchitectureGraph: the system level', () => {
  it('shows the applications, the workers, the stores and the outside services', () => {
    expect(kindsOf(coreloom, 'application')).toEqual(
      expect.arrayContaining(['app:apps/api', 'app:apps/web', 'app:apps/cli']),
    )
    expect(kindsOf(coreloom, 'worker')).toEqual(['system:worker:apps/api'])
    expect(kindsOf(coreloom, 'store')).toEqual([
      'system:store:object-storage',
      'system:store:postgres',
      'system:store:redis',
    ])
    expect(kindsOf(coreloom, 'service')).toContain('system:service:e2b')
    expect(node(coreloom, 'system:store:postgres')?.name).toBe('Postgres')
    expect(node(coreloom, 'system:store:object-storage')?.codeKeys).toContain('external:drive')
  })

  it('shows the packages the applications import as libraries, with uses edges', () => {
    expect(kindsOf(coreloom, 'library')).toEqual([
      'app:packages/auth-policy',
      'app:packages/catalog',
      'app:packages/code-extract',
      'app:packages/codemap',
      'app:packages/feature-flags',
      'app:packages/llm',
      'app:packages/uml',
    ])
    expect(edge(coreloom, 'app:apps/web', 'app:packages/uml')?.kind).toBe('uses')
    expect(edge(coreloom, 'app:apps/cli', 'app:packages/code-extract')?.kind).toBe('uses')
    expect(edge(coreloom, 'app:packages/code-extract', 'app:packages/codemap')?.kind).toBe('uses')
    // A library is never a container: nothing of the system level sits in one.
    const libraries = new Set(kindsOf(coreloom, 'library'))
    expect(coreloom.nodes.filter((item) => libraries.has(item.parent ?? ''))).not.toEqual([])
    expect(
      coreloom.nodes.filter((item) => libraries.has(item.parent ?? '') && item.kind !== 'module'),
    ).toEqual([])
  })

  it('links the API to its stores and services, and to its worker', () => {
    expect(edge(coreloom, 'app:apps/api', 'system:store:postgres')?.kind).toBe('stores')
    expect(edge(coreloom, 'app:apps/api', 'system:store:redis')?.kind).toBe('stores')
    expect(edge(coreloom, 'app:apps/api', 'system:store:object-storage')?.kind).toBe('stores')
    expect(edge(coreloom, 'app:apps/api', 'system:service:e2b')?.kind).toBe('calls')
    expect(edge(coreloom, 'app:apps/api', 'system:worker:apps/api')?.kind).toBe('runs')
    expect(edge(coreloom, 'system:worker:apps/api', 'system:store:redis')?.kind).toBe('stores')
  })

  it('keys what the map has no node for under its own prefix, and nothing else', () => {
    const own = coreloom.nodes.filter((item) => item.key.startsWith(SYSTEM_KEY_PREFIX))
    expect(own.map((item) => item.kind).sort()).toEqual(
      expect.arrayContaining(['service', 'store', 'worker']),
    )
    const mapKeys = new Set(coreloomMap().nodes.map((item) => item.key))
    for (const item of coreloom.nodes) {
      if (!item.key.startsWith(SYSTEM_KEY_PREFIX) && !item.key.endsWith('/')) {
        expect(mapKeys.has(item.key), item.key).toBe(true)
      }
    }
  })
})

describe('buildArchitectureGraph: the application level', () => {
  it('lists the domains of apps/api with their routes, jobs and tables', () => {
    const domains = coreloom.nodes.filter(
      (item) => item.kind === 'domain' && item.parent === 'app:apps/api',
    )
    expect(domains.map((item) => item.name)).toEqual(
      expect.arrayContaining(['architectures', 'code-maps', 'jobs', 'projects']),
    )
    const codeMaps = 'domain:apps/api/app/code-maps'
    expect(processesOf(coreloom, codeMaps).map((process) => process.key)).toEqual(
      expect.arrayContaining([
        'route:apps/api POST /projects/:id/code-maps',
        'route:apps/api GET /code-maps/:id',
      ]),
    )
    const entitiesOf = (parent: string) =>
      coreloom.nodes.filter((item) => item.kind === 'entity' && item.parent === parent)
    expect(entitiesOf(codeMaps).map((item) => item.key)).toContain('table:apps/api code_maps')
    expect(entitiesOf('domain:apps/api/app/projects').map((item) => item.key)).toContain(
      'table:apps/api projects',
    )
    expect(
      processesOf(coreloom, 'domain:apps/api/app/jobs')
        .filter((process) => process.kind === 'job')
        .map((process) => process.name),
    ).toContain('ImportGithubCodeMapJob.process')
    expect(node(coreloom, codeMaps)?.counts).toMatchObject({ routes: 16, entities: 4 })
  })

  it('says which domain depends on which', () => {
    const codeMaps = 'domain:apps/api/app/code-maps'
    expect(edge(coreloom, codeMaps, 'domain:apps/api/app/projects')?.kind).toBe('depends')
    expect(edge(coreloom, codeMaps, 'system:store:object-storage')?.kind).toBe('stores')
  })

  it('reads folders as modules where the map names no domain', () => {
    expect(node(coreloom, 'app:apps/web')?.level).toBe('generic')
    expect(node(coreloom, 'app:apps/api')?.level).toBe('framework')
    expect(node(coreloom, 'apps/web/src/projects/')).toMatchObject({
      kind: 'module',
      parent: 'app:apps/web',
    })
  })
})

describe('buildArchitectureGraph: the module level', () => {
  it('unrolls POST /projects/:id/code-maps from the controller through the services', () => {
    const process = coreloom.processes.find(
      (item) => item.key === 'route:apps/api POST /projects/:id/code-maps',
    ) as GraphProcess
    expect(process.route).toEqual({ method: 'POST', path: '/projects/:id/code-maps' })
    expect(process.steps[0]).toMatchObject({
      key: 'apps/api/app/code-maps/controllers/code-maps-controller.ts#CodeMapsController.store',
      depth: 0,
    })
    expect(tree(process)).toEqual([
      'CodeMapsController.store',
      '  pruneCodeMaps',
      '  deleteCodeMapFiles',
      '  storeCodeMapFile',
      '    keyContentHashes',
      '  readUploadedCodeMap',
      '    inflate',
      '    isGzip',
      '    readCodeMapValue',
      '      parseCodeMap',
      '      importGraphify',
    ])
    expect(process.steps.find((step) => step.name === 'storeCodeMapFile')?.externals).toEqual([
      'external:drive',
    ])
  })

  it('leaves the helpers out', () => {
    const process = coreloom.processes.find(
      (item) => item.key === 'route:apps/api POST /projects/:id/code-maps',
    ) as GraphProcess
    const names = process.steps.map((step) => step.name)
    // A private helper of the controller's file, a serializer, and checks many places call.
    for (const helper of ['webUrl', 'serializeCodeMap', 'codeMapsEnabled', 'findOwnedProject']) {
      expect(names).not.toContain(helper)
    }
  })

  it('gives each table its columns and its model', () => {
    const projects = node(coreloom, 'table:apps/api projects')
    expect(projects?.codeKeys).toContain('apps/api/app/projects/models/project.ts#Project')
    expect(projects?.fields?.map((field) => field.name)).toEqual(
      expect.arrayContaining(['id', 'name', 'user_id']),
    )
  })

  it('keeps every process within the limits, as a tree in pre-order', () => {
    for (const process of coreloom.processes) {
      expect(process.steps.length).toBeLessThanOrEqual(ARCHITECTURE_GRAPH_LIMITS.steps)
      expect(process.steps[0]?.depth).toBe(0)
      for (let index = 1; index < process.steps.length; index += 1) {
        const step = process.steps[index]
        const previous = process.steps[index - 1]
        expect((step?.depth ?? 0) <= (previous?.depth ?? 0) + 1).toBe(true)
      }
    }
  })
})

describe('buildArchitectureGraph: the generic level', () => {
  it('reads a map without applications or domains from its folders and entry points', () => {
    const graph = buildArchitectureGraph(fixtureMap('adonis'))
    expect(kindsOf(graph, 'application')).toContain('app:apps/api')
    expect(node(graph, 'app:apps/api')?.level).toBe('generic')
    expect(node(graph, 'apps/api/app/projects/')).toMatchObject({
      kind: 'module',
      parent: 'app:apps/api',
    })
    const process = graph.processes.find(
      (item) =>
        item.key ===
        'apps/api/app/projects/controllers/projects-controller.ts#ProjectsController.store',
    )
    expect(process).toMatchObject({ kind: 'route', parent: 'apps/api/app/projects/' })
    expect(graph.processes.map((item) => item.kind)).toEqual(
      expect.arrayContaining(['route', 'job', 'command']),
    )
  })

  it('reads a single package at the repository root as one application', () => {
    const graph = buildArchitectureGraph(fixtureMap('frameworks'))
    expect(kindsOf(graph, 'application')).toEqual(['app:.'])
    expect(node(graph, 'src/users/')?.kind).toBe('module')
    expect(kindsOf(graph, 'worker')).toEqual(['system:worker:.'])
  })
})

describe('appRole', () => {
  it('is an application when it runs or nothing imports it, a library otherwise', () => {
    expect(appRole({ hasEntryPoint: true, importedByOtherApps: true })).toBe('application')
    expect(appRole({ hasEntryPoint: false, importedByOtherApps: false })).toBe('application')
    expect(appRole({ hasEntryPoint: true, importedByOtherApps: false })).toBe('application')
    expect(appRole({ hasEntryPoint: false, importedByOtherApps: true })).toBe('library')
  })
})

describe('the stores', () => {
  function tableMap(columnType: string): CodeMap {
    const nodes: CodeMap['nodes'] = [
      { key: 'app:apps/api', name: 'api', path: 'apps/api', kind: 'app' },
      { key: 'apps/api/db/m.ts', name: 'm.ts', path: 'apps/api/db/m.ts', kind: 'file' },
      { key: 'table:apps/api t', name: 't', path: 'apps/api/db/m.ts', kind: 'table' },
      {
        key: 'table:apps/api t.c',
        name: 'c',
        path: 'apps/api/db/m.ts',
        kind: 'column',
        column: { type: columnType },
      },
    ]
    const edges: CodeMap['edges'] = [
      {
        from: 'table:apps/api t',
        to: 'table:apps/api t.c',
        kind: 'contains',
        confidence: 'extracted',
      },
    ]
    return {
      header: {
        version: 2,
        extractor: { name: 'test', version: '1' },
        nodeCount: nodes.length,
        edgeCount: edges.length,
      },
      nodes,
      edges,
    }
  }

  it('reads a SQL database as Postgres only from a column type Postgres alone has', () => {
    expect(kindsOf(buildArchitectureGraph(tableMap('jsonb')), 'store')).toEqual([
      'system:store:postgres',
    ])
    expect(kindsOf(buildArchitectureGraph(tableMap('real[]')), 'store')).toEqual([
      'system:store:postgres',
    ])
    expect(kindsOf(buildArchitectureGraph(tableMap('string')), 'store')).toEqual([
      'system:store:database',
    ])
  })
})

describe('determinism and bounds', () => {
  it('builds the same graph, byte for byte, from the same map in any order', () => {
    const map = coreloomMap()
    const shuffled: CodeMap = {
      ...map,
      nodes: [...map.nodes].reverse(),
      edges: [...map.edges].reverse(),
    }
    const once = JSON.stringify(buildArchitectureGraph(map))
    expect(JSON.stringify(buildArchitectureGraph(map))).toBe(once)
    expect(JSON.stringify(buildArchitectureGraph(shuffled))).toBe(once)
    expect(once).toBe(JSON.stringify(coreloom))
  })

  it('reads back what it builds, and refuses a graph whose links point nowhere', () => {
    expect(parseArchitectureGraph(JSON.parse(JSON.stringify(coreloom)))).toEqual(coreloom)
    const broken = { ...coreloom, edges: [{ from: 'x', to: 'y', kind: 'uses', count: 1 }] }
    expect(parseArchitectureGraph(broken)).toBeNull()
  })

  it('holds no source: only the keys, names, paths and lines of the map', () => {
    const text = JSON.stringify(coreloom)
    expect(text).not.toContain('contentHash')
    expect(text).not.toMatch(/import\s|=>|function\s*\(/)
  })

  it('builds the graph of a 100,000-node map within 3 seconds', () => {
    const map = syntheticMap(100_000)
    expect(map.nodes.length).toBeGreaterThan(99_000)
    const started = performance.now()
    const graph = buildArchitectureGraph(map)
    const elapsed = performance.now() - started
    expect(elapsed).toBeLessThan(3000)
    expect(graph.processes.length).toBeGreaterThan(900)
    expect(parseArchitectureGraph(graph)).not.toBeNull()
  })
})
