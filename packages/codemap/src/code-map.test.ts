import { describe, expect, it } from 'vitest'

import {
  type CodeEdge,
  type CodeNode,
  columnKey,
  dirname,
  domainKey,
  folderKey,
  isRepoPath,
  parseCodeMap,
  routeKey,
  tableKey,
  upgradeCodeMap,
  within,
} from './code-map.ts'
import { fixtureMap } from './test-fixtures.ts'

const CONTROLLER = 'apps/api/app/projects/controllers/projects-controller.ts'
const INPUT = 'apps/api/app/projects/validators/projects-input.ts'
const MIGRATION = 'apps/api/database/migrations/1720000000000_create-projects-table.ts'

/** A map of version 2 with one node of each new kind and one edge of each new kind. */
function frameworkMap(nodes: CodeNode[] = [], edges: CodeEdge[] = []) {
  const all: CodeNode[] = [
    { key: CONTROLLER, name: 'projects-controller.ts', kind: 'file', path: CONTROLLER },
    {
      key: `${CONTROLLER}#ProjectsController.store`,
      name: 'ProjectsController.store',
      kind: 'method',
      path: CONTROLLER,
      line: 30,
    },
    {
      key: routeKey('POST', '/projects', 'apps/api'),
      name: 'POST /projects',
      kind: 'route',
      path: 'apps/api/start/routes.ts',
      line: 97,
      route: { method: 'POST', path: '/projects' },
    },
    {
      key: tableKey('projects', 'apps/api'),
      name: 'projects',
      kind: 'table',
      path: MIGRATION,
      line: 6,
    },
    {
      key: columnKey('projects', 'name', 'apps/api'),
      name: 'name',
      kind: 'column',
      path: MIGRATION,
      line: 9,
      column: { type: 'string', nullable: false },
    },
    {
      key: `${INPUT}#createProjectInput`,
      name: 'createProjectInput',
      kind: 'validator',
      path: INPUT,
      line: 12,
    },
    {
      key: domainKey('apps/api/app/projects'),
      name: 'projects',
      kind: 'domain',
      path: 'apps/api/app/projects',
    },
    ...nodes,
  ]
  const allEdges: CodeEdge[] = [
    {
      from: `${CONTROLLER}#ProjectsController.store`,
      to: 'route:apps/api POST /projects',
      kind: 'serves',
      confidence: 'extracted',
    },
    {
      from: `${CONTROLLER}#ProjectsController.store`,
      to: 'table:apps/api projects',
      kind: 'writes',
      confidence: 'inferred',
    },
    {
      from: `${CONTROLLER}#ProjectsController.store`,
      to: 'table:apps/api projects.name',
      kind: 'reads',
      confidence: 'inferred',
    },
    {
      from: 'table:apps/api projects',
      to: 'table:apps/api projects.name',
      kind: 'contains',
      confidence: 'extracted',
    },
    {
      from: `${INPUT}#createProjectInput`,
      to: 'route:apps/api POST /projects',
      kind: 'validates',
      confidence: 'extracted',
    },
    {
      from: 'domain:apps/api/app/projects',
      to: CONTROLLER,
      kind: 'contains',
      confidence: 'extracted',
    },
    ...edges,
  ]
  return {
    header: {
      version: 2,
      extractor: { name: 'graphify', version: '0.9.108' },
      nodeCount: all.length,
      edgeCount: allEdges.length,
    },
    nodes: all,
    edges: allEdges,
  }
}

describe('parseCodeMap', () => {
  it('accepts an imported map, sent as JSON', () => {
    const map = fixtureMap('frameworks')
    expect(map.header.version).toBe(2)
    expect(parseCodeMap(JSON.parse(JSON.stringify(map)))).toEqual({ ok: true, map })
  })

  it('accepts routes, tables, columns, validators and domains with their edges', () => {
    const map = frameworkMap()
    expect(parseCodeMap(JSON.parse(JSON.stringify(map)))).toEqual({ ok: true, map })
  })

  it('refuses keys that do not match their fields, fields on the wrong kind and wrong ends', () => {
    const result = parseCodeMap(
      frameworkMap(
        [
          {
            key: 'route:GET /other',
            name: 'GET /projects',
            kind: 'route',
            route: { method: 'GET', path: '/projects' },
          },
          { key: 'route:GET /bare', name: 'GET /bare', kind: 'route' },
          { key: 'table:a b', name: 'a b', kind: 'table' },
          { key: 'table:users.id.x', name: 'id.x', kind: 'column' },
          { key: 'domain:apps/web', name: 'web', kind: 'domain', path: 'apps/api' },
          { key: 'src/v.ts#v', name: 'v', kind: 'validator' },
          {
            key: 'src/a.ts',
            name: 'a.ts',
            kind: 'file',
            path: 'src/a.ts',
            route: { method: 'GET', path: '/a' },
          },
        ],
        [
          {
            from: `${CONTROLLER}#ProjectsController.store`,
            to: CONTROLLER,
            kind: 'serves',
            confidence: 'extracted',
          },
          {
            from: `${CONTROLLER}#ProjectsController.store`,
            to: 'route:apps/api POST /projects',
            kind: 'validates',
            confidence: 'extracted',
          },
        ],
      ),
    )
    expect(result).toEqual({
      ok: false,
      problems: [
        "nodes.7: A route's key is routeKey(GET, /projects, scope)",
        'nodes.8: A route needs its method and path',
        'nodes.9: A table is named without spaces or dots, and keyed tableKey(name, scope)',
        'nodes.10: A column is named without spaces or dots, and keyed columnKey(table, name, scope)',
        'nodes.11: A domain has a path, its folder, and is keyed domainKey(path)',
        'nodes.12: A validator is a symbol: it has a path and is keyed path#Name',
        'nodes.13: Only a route has a route field',
        'edges.6.to: A serves edge cannot end at a file',
        'edges.7.from: A validates edge cannot start at a method',
      ],
    })
  })

  it('refuses a route path with a space and a v2 kind in a map of version 1', () => {
    const map = frameworkMap()
    const route = map.nodes[2] as CodeNode
    route.route = { method: 'POST', path: '/projects list' }
    expect(parseCodeMap(map)).toMatchObject({
      ok: false,
      problems: expect.arrayContaining([
        'nodes.2.route.path: Expected a route path starting with / and without spaces',
      ]),
    })
    const v1 = frameworkMap()
    expect(parseCodeMap({ ...v1, header: { ...v1.header, version: 1 } })).toMatchObject({
      ok: false,
      problems: expect.arrayContaining([expect.stringMatching(/^nodes\.2\.kind: /)]),
    })
  })

  it('reads a map of version 1 as version 2, keys and kinds unchanged', () => {
    // What the CLI published on npm sends, and what Drive holds since the first maps: the map of
    // this repository's fixture as an importer of version 1 wrote it.
    const current = fixtureMap('adonis')
    const v1 = JSON.parse(JSON.stringify({ ...current, header: { ...current.header, version: 1 } }))
    expect(v1.nodes.some((node: CodeNode) => node.kind === 'module')).toBe(true)

    expect(parseCodeMap(v1)).toEqual({ ok: true, map: current })
    expect(upgradeCodeMap(v1)).toEqual(current)
    expect(upgradeCodeMap(current)).toEqual(current)
    // A small one, as the API's own tests send it.
    expect(
      parseCodeMap({
        header: {
          version: 1,
          extractor: { name: 'graphify', version: '0.9.108' },
          nodeCount: 1,
          edgeCount: 0,
        },
        nodes: [{ key: 'src/a.ts', name: 'a.ts', kind: 'file', path: 'src/a.ts' }],
        edges: [],
      }),
    ).toMatchObject({ ok: true, map: { header: { version: 2 } } })
  })

  it('refuses an unknown version with a clear problem', () => {
    const map = frameworkMap()
    for (const version of [3, 'x', 0]) {
      expect(parseCodeMap({ ...map, header: { ...map.header, version } })).toEqual({
        ok: false,
        problems: [
          `header.version: Unsupported code map version ${JSON.stringify(version)}: this reader ` +
            'reads versions 1 and 2.',
        ],
      })
    }
    expect(parseCodeMap({ ...map, header: { ...map.header, version: undefined } })).toMatchObject({
      ok: false,
      problems: [expect.stringMatching(/^header\.version: /)],
    })
    expect(parseCodeMap('map')).toMatchObject({ ok: false })
  })

  it('refuses duplicate keys, unknown ends, wrong counts and paths outside the repository', () => {
    const result = parseCodeMap({
      header: {
        version: 1,
        extractor: { name: 'graphify', version: '0.9.108' },
        nodeCount: 3,
        edgeCount: 1,
      },
      nodes: [
        { key: 'a.ts', name: 'a.ts', kind: 'file', path: 'a.ts' },
        { key: 'a.ts', name: 'a.ts', kind: 'file', path: 'a.ts' },
        { key: 'b', name: 'b', kind: 'file', path: '../b.ts' },
      ],
      edges: [{ from: 'a.ts', to: 'gone', kind: 'calls', confidence: 'extracted' }],
    })
    expect(result).toEqual({
      ok: false,
      problems: [
        'nodes.2.path: Expected a relative path inside the repository',
        'nodes.1.key: Duplicate key a.ts',
        'edges.0.to: Unknown node gone',
      ],
    })
    const valid = { key: 'a.ts', name: 'a.ts', kind: 'file', path: 'a.ts' }
    expect(
      parseCodeMap({
        header: { version: 1, extractor: { name: 'x', version: '1' }, nodeCount: 1, edgeCount: 1 },
        nodes: [valid, valid],
        edges: [{ from: 'a.ts', to: 'gone', kind: 'calls', confidence: 'extracted' }],
      }),
    ).toEqual({
      ok: false,
      problems: [
        'nodes.1.key: Duplicate key a.ts',
        'edges.0.to: Unknown node gone',
        'header: The header counts do not match the nodes and edges',
      ],
    })
  })
})

describe('keys of version 2', () => {
  it('name a route, a table, a column and a domain, scoped by their package when it has a folder', () => {
    expect(routeKey('GET', '/projects/:id')).toBe('route:GET /projects/:id')
    expect(routeKey('GET', '/projects/:id', 'apps/api')).toBe('route:apps/api GET /projects/:id')
    expect(tableKey('projects')).toBe('table:projects')
    expect(tableKey('projects', 'apps/api')).toBe('table:apps/api projects')
    expect(columnKey('projects', 'name')).toBe('table:projects.name')
    expect(columnKey('projects', 'name', 'apps/api')).toBe('table:apps/api projects.name')
    expect(domainKey('apps/api/app/projects')).toBe('domain:apps/api/app/projects')
  })
})

describe('paths', () => {
  it('accepts only relative paths inside the repository', () => {
    expect(isRepoPath('apps/api/start/routes.ts')).toBe(true)
    for (const path of [
      '/etc/passwd',
      '../a',
      'a/../b',
      'a//b',
      './a',
      'C:/a',
      'a\\b',
      'a\nb',
      'a/',
    ]) {
      expect(isRepoPath(path)).toBe(false)
    }
  })

  it('names folders and tells what lies inside one', () => {
    expect(folderKey('apps/api')).toBe('apps/api/')
    expect(dirname('apps/api/start/routes.ts')).toBe('apps/api/start')
    expect(dirname('README.md')).toBe('')
    expect(within('apps/api/start/routes.ts', 'apps/api')).toBe(true)
    expect(within('apps/apix/a.ts', 'apps/api')).toBe(false)
    expect(within('anything', '')).toBe(true)
  })
})
