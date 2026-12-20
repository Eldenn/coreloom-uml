import { describe, expect, it } from 'vitest'

import {
  ARCHITECTURE_GRAPH_LIMITS,
  type ArchitectureGraph,
  appRole,
  buildArchitectureGraph,
  domainDependencies,
  domainDependencyEvidence,
  type GraphProcess,
  PROCESS_HELPER_RULE,
  parseArchitectureGraph,
  SYSTEM_KEY_PREFIX,
} from './code-graph-levels.ts'
import { CODE_MAP_LIMITS, type CodeMap } from './code-map.ts'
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
      // Packages with no code file (presets, settings, a Dockerfile): never an application.
      'app:infra/evals/templates/claude-code',
      'app:infra/evals/templates/codex',
      'app:packages/auth-policy',
      'app:packages/catalog',
      'app:packages/code-extract',
      'app:packages/codemap',
      'app:packages/config',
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
    // Its jobs' services write tables (ImportGithubCodeMapJob writes code_maps).
    expect(edge(coreloom, 'system:worker:apps/api', 'system:store:postgres')?.kind).toBe('stores')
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
  it('unrolls POST /projects/:id/code-maps from the controller through the services, siblings by key', () => {
    const process = coreloom.processes.find(
      (item) => item.key === 'route:apps/api POST /projects/:id/code-maps',
    ) as GraphProcess
    expect(process.route).toEqual({ method: 'POST', path: '/projects/:id/code-maps' })
    expect(process.stepOrder).toBe('key')
    expect(process.steps[0]).toMatchObject({
      key: 'apps/api/app/code-maps/controllers/code-maps-controller.ts#CodeMapsController.store',
      depth: 0,
    })
    // A deterministic tree, NOT the call order: the controller reads, stores, prunes, then
    // deletes, but the map holds no call order, so siblings come by key.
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
  it('is an application when it holds code and runs or nothing imports it, a library otherwise', () => {
    const role = (hasCode: boolean, hasEntryPoint: boolean, importedByOtherApps: boolean) =>
      appRole({ hasCode, hasEntryPoint, importedByOtherApps })
    expect(role(true, true, true)).toBe('application')
    expect(role(true, false, false)).toBe('application')
    expect(role(true, true, false)).toBe('application')
    expect(role(true, false, true)).toBe('library')
    expect(role(false, false, false)).toBe('library')
  })
})

/** A version 2 map of these nodes and links. */
function tinyMap(nodes: CodeMap['nodes'], edges: CodeMap['edges'] = []): CodeMap {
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

function link(from: string, to: string, kind: CodeMap['edges'][number]['kind']) {
  return { from, to, kind, confidence: 'extracted' as const }
}

describe('the helper rule', () => {
  it('counts no call from a test file: a service many tests call stays a step', () => {
    const controller = 'src/orders/controller.ts#OrdersController.store'
    const service = 'src/orders/service.ts#createOrder'
    const nodes: CodeMap['nodes'] = [
      {
        key: 'route:POST /orders',
        name: 'POST /orders',
        path: 'src/routes.ts',
        kind: 'route',
        route: { method: 'POST', path: '/orders' },
      },
      {
        key: controller,
        name: 'OrdersController.store',
        path: 'src/orders/controller.ts',
        kind: 'method',
      },
      { key: service, name: 'createOrder', path: 'src/orders/service.ts', kind: 'function' },
      {
        key: 'src/orders/repo.ts#save',
        name: 'save',
        path: 'src/orders/repo.ts',
        kind: 'function',
      },
    ]
    const edges = [
      link(controller, 'route:POST /orders', 'serves'),
      link(controller, service, 'calls'),
      link(service, 'src/orders/repo.ts#save', 'calls'),
    ]
    for (let index = 0; index < PROCESS_HELPER_RULE.minCallers + 2; index += 1) {
      const test = `tests/orders-${index}.spec.ts#case${index}`
      nodes.push({
        key: test,
        name: `case${index}`,
        path: `tests/orders-${index}.spec.ts`,
        kind: 'function',
      })
      edges.push(link(test, service, 'calls'))
    }
    const process = buildArchitectureGraph(tinyMap(nodes, edges)).processes.find(
      (item) => item.key === 'route:POST /orders',
    ) as GraphProcess
    expect(process.steps.map((step) => step.name)).toEqual([
      'OrdersController.store',
      'createOrder',
      'save',
    ])
  })
})

describe('names and bounds the schema holds', () => {
  it('cuts a module name built from a folder past the name limit, and reads back', () => {
    const folder = 'x'.repeat(230)
    const path = `src/${folder}/a.ts`
    const graph = buildArchitectureGraph(tinyMap([{ key: path, name: 'a.ts', path, kind: 'file' }]))
    const module = node(graph, `src/${folder}/`)
    expect(module?.name).toHaveLength(CODE_MAP_LIMITS.name)
    expect(parseArchitectureGraph(graph)).not.toBeNull()
  })

  it('cuts past the node limit by kind, the system level first', () => {
    const nodes: CodeMap['nodes'] = []
    for (let index = 0; index <= ARCHITECTURE_GRAPH_LIMITS.nodes; index += 1) {
      const path = `apps/api/m${String(index).padStart(5, '0')}/a.ts`
      nodes.push({ key: path, name: 'a.ts', path, kind: 'file' })
    }
    nodes.push({ key: 'module:pg', name: 'pg', kind: 'module' })
    const graph = buildArchitectureGraph(
      tinyMap(nodes, [link('apps/api/m00000/a.ts', 'module:pg', 'imports')]),
    )
    expect(graph.truncated).toBe(true)
    expect(graph.nodes).toHaveLength(ARCHITECTURE_GRAPH_LIMITS.nodes)
    // Sorted by key, `system:` comes after every `apps/...` folder: it is kept all the same.
    expect(kindsOf(graph, 'store')).toEqual(['system:store:postgres'])
    expect(kindsOf(graph, 'application')).toEqual(['app:apps/api'])
    expect(graph.nodes.map((item) => item.key)).toEqual(
      [...graph.nodes.map((item) => item.key)].sort(),
    )
    expect(parseArchitectureGraph(graph)).not.toBeNull()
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

  it('reads a SQL database as Postgres only from a type no other engine has', () => {
    for (const type of ['citext', 'tsvector', 'real[]', 'varchar(255)[]']) {
      expect(kindsOf(buildArchitectureGraph(tableMap(type)), 'store'), type).toEqual([
        'system:store:postgres',
      ])
    }
    // Builder methods Knex offers on every dialect tell no engine.
    for (const type of ['uuid', 'inet', 'jsonb', 'string']) {
      expect(kindsOf(buildArchitectureGraph(tableMap(type)), 'store'), type).toEqual([
        'system:store:database',
      ])
    }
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

describe('domainDependencies', () => {
  const dependencies = domainDependencies(coreloomMap())
  const find = (from: string, to: string) =>
    dependencies.find((item) => item.from === from && item.to === to)

  it('finds known dependencies between the domains of apps/api, never one to itself', () => {
    expect(
      find('domain:apps/api/app/code-maps', 'domain:apps/api/app/projects')?.count,
    ).toBeGreaterThan(0)
    expect(
      find('domain:apps/api/app/assistant', 'domain:apps/api/app/code-maps')?.count,
    ).toBeGreaterThan(0)
    expect(dependencies.every((item) => item.from !== item.to)).toBe(true)
    // Within one application only: nothing of apps/web depends on a domain of apps/api.
    expect(
      dependencies.some(
        (item) => item.from.startsWith('apps/web/') && item.to.startsWith('domain:apps/api/'),
      ),
    ).toBe(false)
  })

  it("is exactly what the graph draws as its modules' depends edges", () => {
    const units = new Set(
      coreloom.nodes
        .filter((item) => item.kind === 'domain' || item.kind === 'module')
        .map((item) => item.key),
    )
    const drawn = coreloom.edges
      .filter((item) => item.kind === 'depends' && units.has(item.from) && units.has(item.to))
      .map(({ from, to, count }) => ({ from, to, count }))
    expect(drawn.length).toBeGreaterThan(0)
    expect(drawn).toEqual(dependencies)
  })

  it('counts imports and calls between modules, never from a test', () => {
    const file = (path: string) => ({ key: path, name: path, path, kind: 'file' as const })
    const link = (from: string, to: string, kind: 'imports' | 'calls') => ({
      from,
      to,
      kind,
      confidence: 'extracted' as const,
    })
    const map: CodeMap = {
      header: { version: 2, extractor: { name: 'test', version: '1' }, nodeCount: 4, edgeCount: 4 },
      nodes: [
        file('src/orders/a.ts'),
        file('src/billing/b.ts'),
        file('src/orders/c.ts'),
        file('tests/orders.spec.ts'),
      ],
      edges: [
        link('src/orders/a.ts', 'src/billing/b.ts', 'imports'),
        link('src/orders/c.ts', 'src/billing/b.ts', 'calls'),
        link('src/orders/a.ts', 'src/orders/c.ts', 'imports'),
        link('tests/orders.spec.ts', 'src/billing/b.ts', 'imports'),
      ],
    }
    expect(domainDependencies(map)).toEqual([{ from: 'src/orders/', to: 'src/billing/', count: 2 }])
    expect(domainDependencyEvidence(map)).toEqual([
      {
        from: 'src/orders/',
        to: 'src/billing/',
        count: 2,
        evidence: {
          from: { key: 'src/orders/a.ts', path: 'src/orders/a.ts' },
          to: { key: 'src/billing/b.ts', path: 'src/billing/b.ts' },
        },
      },
    ])
  })

  it('gives the same pairs with their evidence', () => {
    expect(
      domainDependencyEvidence(coreloomMap()).map(({ from, to, count }) => ({ from, to, count })),
    ).toEqual(dependencies)
  })
})
