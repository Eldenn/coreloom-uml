import { describe, expect, it } from 'vitest'

import {
  appKey,
  CODE_MAP_LIMITS,
  type CodeEdge,
  type CodeMap,
  type CodeNode,
  columnKey,
  dirname,
  domainKey,
  edgeEndsProblem,
  externalKey,
  folderKey,
  isControlCharacter,
  isRepoPath,
  parseCodeMap,
  routeKey,
  tableKey,
  toCodeMapV1,
  upgradeCodeMap,
  within,
} from './code-map.ts'
import { fixtureMap } from './test-fixtures.ts'

const CONTROLLER = 'apps/api/app/projects/controllers/projects-controller.ts'
const STORE = `${CONTROLLER}#ProjectsController.store`
const INPUT = 'apps/api/app/projects/validators/projects-input.ts'
const MIGRATION = 'apps/api/database/migrations/1720000000000_create-projects-table.ts'
const OWNER = 'apps/api/app/shared/authorization/assert-owner.ts'
const JOB = 'apps/api/app/jobs/refresh-skills_job.ts'
const MODEL = 'apps/api/app/projects/models/project.ts'
const HASH = 'a'.repeat(64)

/** A map that must parse. */
function parseOk(value: unknown): CodeMap {
  const result = parseCodeMap(value)
  if (!result.ok) throw new Error(result.problems.join('\n'))
  return result.map
}

/** A map of version 2 with nodes and edges of every new kind. */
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
    {
      key: `${OWNER}#assertOwner`,
      name: 'assertOwner',
      kind: 'guard',
      path: OWNER,
      line: 8,
      contentHash: HASH,
    },
    { key: appKey('apps/api'), name: 'api', kind: 'app', path: 'apps/api' },
    { key: externalKey('api.github.com'), name: 'api.github.com', kind: 'external' },
    {
      key: `${JOB}#RefreshSkillsJob`,
      name: 'RefreshSkillsJob',
      kind: 'class',
      path: JOB,
      entry: 'job',
    },
    { key: `${MODEL}#Project`, name: 'Project', kind: 'class', path: MODEL, contentHash: HASH },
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
    {
      from: 'app:apps/api',
      to: 'domain:apps/api/app/projects',
      kind: 'contains',
      confidence: 'extracted',
    },
    { from: `${OWNER}#assertOwner`, to: STORE, kind: 'guards', confidence: 'extracted' },
    { from: STORE, to: `${JOB}#RefreshSkillsJob`, kind: 'dispatches', confidence: 'extracted' },
    { from: STORE, to: 'external:api.github.com', kind: 'calls', confidence: 'inferred' },
    {
      from: `${MODEL}#Project`,
      to: 'table:apps/api projects',
      kind: 'references',
      confidence: 'inferred',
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

  it('accepts every kind of version 2 with its edges, and content hashes', () => {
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
          { key: 'src/g.ts#g', name: 'g', kind: 'guard' },
          { key: 'app:', name: 'root', kind: 'app' },
          { key: 'app:apps/web', name: 'web', kind: 'app', path: 'apps/api' },
          { key: 'external:s3', name: 's3', kind: 'external', path: 'src/s3.ts' },
          { key: 'external:other', name: 'mail', kind: 'external' },
          {
            key: 'src/h.ts',
            name: 'h.ts',
            kind: 'file',
            path: 'src/h.ts',
            contentHash: 'A'.repeat(64),
          },
          { key: 'src/i.ts', name: 'i.ts', kind: 'file', path: 'src/i.ts', contentHash: 'ab' },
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
          { from: STORE, to: STORE, kind: 'guards', confidence: 'extracted' },
          {
            from: STORE,
            to: 'table:apps/api projects',
            kind: 'dispatches',
            confidence: 'extracted',
          },
          {
            from: 'external:api.github.com',
            to: 'route:apps/api POST /projects',
            kind: 'serves',
            confidence: 'extracted',
          },
        ],
      ),
    )
    expect(result).toEqual({
      ok: false,
      problems: [
        'nodes.24.contentHash: Expected a lower-case sha256 in hex (64 characters)',
        'nodes.25.contentHash: Expected a lower-case sha256 in hex (64 characters)',
        "nodes.12: A route's key is routeKey(GET, /projects, scope)",
        'nodes.13: A route needs its method and path',
        'nodes.14: A table is named without spaces or dots, and keyed tableKey(name, scope)',
        'nodes.15: A column is named without spaces or dots, and keyed columnKey(table, name, scope)',
        'nodes.16: A domain has a path, its folder, and is keyed domainKey(path)',
        'nodes.17: A validator is a symbol: it has a path and is keyed path#Name',
        'nodes.18: Only a route has a route field',
        'nodes.19: A guard is a symbol: it has a path and is keyed path#Name',
        'nodes.20: An app is keyed appKey(path), its folder; app:. without a path at the root',
        'nodes.21: An app is keyed appKey(path), its folder; app:. without a path at the root',
        'nodes.22: An external has no path and is keyed externalKey(name)',
        'nodes.23: An external has no path and is keyed externalKey(name)',
        'edges.11.to: A serves edge cannot end at a file',
        'edges.12.from: A validates edge cannot start at a method',
        'edges.13.from: A guards edge cannot start at a method',
        'edges.14.to: A dispatches edge cannot end at a table',
        'edges.15.from: A serves edge cannot start at an external',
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

/** A map of version 2 holding just these nodes and edges. */
function small(nodes: CodeNode[], edges: CodeEdge[] = []) {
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

const link = (from: string, to: string, kind: CodeEdge['kind']): CodeEdge => ({
  from,
  to,
  kind,
  confidence: 'extracted',
})

describe('parseCodeMap, bounds and ends of version 2', () => {
  it('accepts a guard or a validator on a whole class', () => {
    const controller = { key: 'src/c.ts#C', name: 'C', kind: 'class', path: 'src/c.ts' } as const
    const guard = { key: 'src/g.ts#Auth', name: 'Auth', kind: 'guard', path: 'src/g.ts' } as const
    const dto = { key: 'src/d.ts#Dto', name: 'Dto', kind: 'validator', path: 'src/d.ts' } as const
    const map = small(
      [controller, guard, dto],
      [link(guard.key, controller.key, 'guards'), link(dto.key, controller.key, 'validates')],
    )
    expect(parseCodeMap(map)).toMatchObject({ ok: true })
  })

  it('takes route and column keys up to their bounds, within the limit of a key', () => {
    const scope = `a/${'s'.repeat(CODE_MAP_LIMITS.scope - 2)}`
    const path = `/${'p'.repeat(CODE_MAP_LIMITS.routePath - 1)}`
    const table = 't'.repeat(CODE_MAP_LIMITS.name)
    const column = 'c'.repeat(CODE_MAP_LIMITS.name)
    const nodes: CodeNode[] = [
      {
        key: routeKey('OPTIONS', path, scope),
        name: 'longest route',
        kind: 'route',
        route: { method: 'OPTIONS', path },
      },
      { key: tableKey(table, scope), name: table, kind: 'table' },
      { key: columnKey(table, column, scope), name: column, kind: 'column' },
    ]
    for (const node of nodes) expect(node.key.length).toBeLessThanOrEqual(CODE_MAP_LIMITS.key)
    expect(parseCodeMap(small(nodes))).toMatchObject({ ok: true })

    const wider = `${scope}x`
    expect(
      parseCodeMap(
        small([
          {
            key: routeKey('GET', '/x', wider),
            name: 'GET /x',
            kind: 'route',
            route: { method: 'GET', path: '/x' },
          },
        ]),
      ),
    ).toEqual({ ok: false, problems: ["nodes.0: A route's key is routeKey(GET, /x, scope)"] })
    const symbol = `${'f'.repeat(CODE_MAP_LIMITS.path)}#${'n'.repeat(CODE_MAP_LIMITS.key - 1025)}`
    expect(parseCodeMap(small([{ key: symbol, name: 'n', kind: 'variable' }]))).toMatchObject({
      ok: true,
    })
    expect(parseCodeMap(small([{ key: `${symbol}n`, name: 'n', kind: 'variable' }]))).toMatchObject(
      {
        ok: false,
      },
    )
  })

  it('refuses control characters in the texts of version 2', () => {
    const table = { key: 'table:t', name: 't', kind: 'table' } as const
    expect(
      parseCodeMap(
        small([
          table,
          {
            key: 'table:t.c',
            name: 'c',
            kind: 'column',
            column: { type: 'x\nfunction(){ return secret }' },
          },
          { key: 'external:mail\u0007', name: 'mail\u0007', kind: 'external' },
          { key: 'app:x', name: 'api\n', kind: 'app', path: 'x' },
        ]),
      ),
    ).toEqual({
      ok: false,
      problems: [
        'nodes.1.column.type: Expected no control character',
        'nodes.2: The name of an external holds a control character',
        'nodes.3: The name of an app holds a control character',
      ],
    })
  })

  it('keeps contains, columns and content hashes to what they mean', () => {
    const route = {
      key: 'route:GET /r',
      name: 'GET /r',
      kind: 'route',
      route: { method: 'GET', path: '/r' },
      contentHash: HASH,
    } as const
    const file = { key: 'src/a.ts', name: 'a.ts', kind: 'file', path: 'src/a.ts' } as const
    const table = { key: 'table:t', name: 't', kind: 'table', contentHash: HASH } as const
    const column = { key: 'table:t.c', name: 'c', kind: 'column' } as const
    const app = { key: 'app:apps/api', name: 'api', kind: 'app', path: 'apps/api' } as const
    const domain = {
      key: 'domain:apps/api/app/x',
      name: 'x',
      kind: 'domain',
      path: 'apps/api/app/x',
    } as const
    const external = { key: 'external:s3', name: 's3', kind: 'external' } as const
    expect(
      parseCodeMap(
        small(
          [
            route,
            file,
            table,
            column,
            app,
            domain,
            { ...external, contentHash: HASH },
            { key: 'table:u.id', name: 'id', kind: 'column' },
            { key: 'module:zod', name: 'zod', kind: 'module', contentHash: HASH },
          ],
          [
            link(table.key, column.key, 'contains'),
            link(app.key, domain.key, 'contains'),
            link(domain.key, file.key, 'contains'),
            link(app.key, file.key, 'contains'),
            link(route.key, column.key, 'contains'),
            link(domain.key, app.key, 'contains'),
            link(table.key, file.key, 'contains'),
            link(file.key, external.key, 'contains'),
          ],
        ),
      ),
    ).toEqual({
      ok: false,
      problems: [
        'nodes.6: An external has no text of its own to hash',
        'nodes.7: A column needs its table, table:u',
        'nodes.8: A module has no text of its own to hash',
        'edges.4: A column cannot be contained by a route',
        'edges.5: A domain cannot contain an app',
        'edges.6: A table cannot contain a file',
        'edges.7: An external cannot be contained by a file',
      ],
    })
  })
})

describe('toCodeMapV1', () => {
  it('turns a map with facts of version 1 only back into version 1, and refuses the others', () => {
    const imported = fixtureMap('adonis')
    const v1 = toCodeMapV1(imported)
    expect(v1).toEqual(
      JSON.parse(JSON.stringify({ ...imported, header: { ...imported.header, version: 1 } })),
    )
    // What a server of version 1 reads, and back.
    expect(parseCodeMap(v1)).toEqual({ ok: true, map: imported })

    expect(toCodeMapV1(parseOk(frameworkMap()))).toBeNull()
    const [first, ...rest] = imported.nodes
    const hashed = { ...imported, nodes: [{ ...(first as CodeNode), contentHash: HASH }, ...rest] }
    expect(toCodeMapV1(hashed)).toBeNull()
    const edge = { from: imported.nodes[0]?.key ?? '', to: imported.nodes[1]?.key ?? '' }
    const dispatched = {
      ...imported,
      edges: [
        ...imported.edges,
        { ...edge, kind: 'dispatches' as const, confidence: 'extracted' as const },
      ],
    }
    expect(toCodeMapV1(dispatched)).toBeNull()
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
    expect(appKey('apps/api')).toBe('app:apps/api')
    expect(appKey('')).toBe('app:.')
    expect(externalKey('api.stripe.com')).toBe('external:api.stripe.com')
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

describe('edgeEndsProblem', () => {
  it('answers what parseCodeMap would refuse in an edge, and nothing for an edge it accepts', () => {
    expect(edgeEndsProblem('serves', 'method', 'route')).toBeUndefined()
    expect(edgeEndsProblem('dispatches', 'method', 'class')).toBeUndefined()
    expect(edgeEndsProblem('contains', 'file', 'class')).toBeUndefined()
    expect(edgeEndsProblem('dispatches', 'method', 'guard')).toBe(
      'A dispatches edge cannot end at a guard',
    )
    expect(edgeEndsProblem('contains', 'table', 'file')).toBe('A table cannot contain a file')
  })
})

describe('isControlCharacter', () => {
  // C0, DEL, C1, bidi overrides and isolates, zero-width characters, the BOM, U+2028 and U+2029.
  const refused = [
    '\u0000',
    '\n',
    '\u001b',
    '\u007f',
    '\u0085',
    '\u009b',
    '\u202a',
    '\u202e',
    '\u2066',
    '\u2069',
    '\u200b',
    '\u200d',
    '\u200f',
    '\ufeff',
    '\u2028',
    '\u2029',
  ]

  it('refuses controls, format characters and line or paragraph separators', () => {
    for (const char of refused) {
      expect(isControlCharacter(char), `U+${char.codePointAt(0)?.toString(16)}`).toBe(true)
    }
    for (const char of ['a', ' ', 'é', '中', '😀', '-', '\u00a0']) {
      expect(isControlCharacter(char), char).toBe(false)
    }
  })

  it('keeps them out of paths, route paths and names of version 2', () => {
    expect(isRepoPath('src/ok.ts')).toBe(true)
    expect(isRepoPath('src/a\u202eb.ts')).toBe(false)
    expect(isRepoPath('src/\u200bhidden.ts')).toBe(false)
    const map = (name: string, path: string) => ({
      header: { version: 2, extractor: { name: 'x', version: '1' }, nodeCount: 1, edgeCount: 0 },
      nodes: [{ key: routeKey('GET', path), name, kind: 'route', route: { method: 'GET', path } }],
      edges: [],
    })
    expect(parseCodeMap(map('GET /a', '/a')).ok).toBe(true)
    expect(parseCodeMap(map('GET /a\u2028', '/a')).ok).toBe(false)
    expect(parseCodeMap(map('GET /a\u202e', '/a\u202e')).ok).toBe(false)
  })
})
