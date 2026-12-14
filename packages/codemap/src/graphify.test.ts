import { describe, expect, it } from 'vitest'

import { codeMapSchema } from './code-map.ts'
import { DEFAULT_EXCLUDE } from './excluded-paths.ts'
import { cleanName, defaultGraphifyIgnore, importGraphify } from './graphify.ts'
import { readGraph } from './test-fixtures.ts'

const ROUTES = 'apps/api/start/routes.ts'
const CONTROLLER = 'apps/api/app/projects/controllers/projects-controller.ts'

function graph(nodes: unknown[], links: unknown[] = [], schemaVersion: unknown = 1) {
  return { graph: { schema_version: schemaVersion, graphify_version: '0.9.108' }, nodes, links }
}

function imported(value: unknown, options = {}) {
  const result = importGraphify(value, options)
  if (!result.ok) throw new Error(result.problems.join('\n'))
  return result
}

describe('importGraphify', () => {
  it('reads the reduced graph of this repository into a valid code map', () => {
    const { map, skipped } = imported(readGraph('adonis'), {
      repository: 'https://github.com/eldenn/coreloom-uml',
      branch: 'main',
      commit: 'c888ba6',
      generatedAt: '2026-11-14T01:00:00Z',
    })

    expect(codeMapSchema.safeParse(map).success).toBe(true)
    expect(map.header).toEqual({
      version: 2,
      extractor: { name: 'graphify', version: '0.9.108' },
      repository: 'https://github.com/eldenn/coreloom-uml',
      branch: 'main',
      commit: 'c888ba6',
      generatedAt: '2026-11-14T01:00:00Z',
      nodeCount: map.nodes.length,
      edgeCount: map.edges.length,
    })
    // Decorator names and the package declarations are not nodes.
    expect(skipped.nodes).toBeGreaterThan(0)

    const byKey = new Map(map.nodes.map((node) => [node.key, node]))
    expect(byKey.get(CONTROLLER)).toMatchObject({ kind: 'file', name: 'projects-controller.ts' })
    expect(byKey.get(`${CONTROLLER}#ProjectsController`)).toMatchObject({
      kind: 'class',
      path: CONTROLLER,
      line: 14,
    })
    expect(byKey.get(`${CONTROLLER}#ProjectsController.show`)).toMatchObject({
      kind: 'method',
      name: 'ProjectsController.show',
    })
    expect(
      byKey.get('apps/api/app/projects/services/owned-project.ts#findOwnedProject')?.kind,
    ).toBe('function')
    // Two `limits.ts`: graphify labels them with a longer path; both are files.
    expect(byKey.get('apps/api/app/projects/constants/limits.ts')?.kind).toBe('file')
    expect(byKey.get('apps/api/app/architectures/constants/limits.ts')?.kind).toBe('file')
    // One node per outside package, whether graphify saw it in the code or the manifest.
    expect(map.nodes.filter((node) => node.kind === 'module').map((node) => node.key)).toEqual([
      'module:@adonisjs/core',
      'module:@adonisjs/lucid',
      'module:@coreloom-uml/catalog',
      'module:@nemoventures/adonis-jobs',
      'module:@vinejs/vine',
      'module:luxon',
    ])
    expect(byKey.get('apps/api/app/projects/models/project.ts#Project')?.annotations).toEqual([
      'belongsTo',
      'column',
      'dateTime',
      'hasMany',
      'hasOne',
    ])
  })

  it('maps relations to the map’s edge kinds, read in their own direction', () => {
    const { map } = imported(readGraph('adonis'))
    const has = (from: string, to: string, kind: string) =>
      map.edges.some((edge) => edge.from === from && edge.to === to && edge.kind === kind)

    expect(has(CONTROLLER, `${CONTROLLER}#ProjectsController`, 'contains')).toBe(true)
    expect(
      has(`${CONTROLLER}#ProjectsController`, `${CONTROLLER}#ProjectsController.index`, 'contains'),
    ).toBe(true)
    expect(
      has(
        `${CONTROLLER}#ProjectsController.show`,
        'apps/api/app/projects/services/owned-project.ts#findOwnedProject',
        'calls',
      ),
    ).toBe(true)
    expect(has(`${ROUTES}#projectsController`, CONTROLLER, 'imports')).toBe(true)
    expect(has(CONTROLLER, ROUTES, 'imports')).toBe(false)
    expect(
      map.edges.find(
        (edge) =>
          edge.from === `${CONTROLLER}#ProjectsController.index` &&
          edge.to === 'apps/api/app/projects/serializers/project-serializer.ts#serializeProject',
      ),
    ).toEqual(expect.objectContaining({ kind: 'calls', confidence: 'inferred' }))
    expect(new Set(map.edges.map((edge) => edge.kind))).toEqual(
      new Set(['contains', 'imports', 'calls', 'references']),
    )
  })

  it('gives the same map for the same graph', () => {
    const first = imported(readGraph('adonis')).map
    const second = imported(readGraph('adonis')).map
    expect(JSON.stringify(second)).toBe(JSON.stringify(first))
  })

  it('refuses an unknown schema version with a clear message', () => {
    const result = importGraphify(graph([], [], 2))
    expect(result).toEqual({
      ok: false,
      problems: [
        'Unsupported graphify schema_version 2: this importer reads version 1 (graphifyy 0.9.108).',
      ],
    })
    expect(importGraphify({ nodes: [] })).toMatchObject({ ok: false })
    expect(importGraphify('graph')).toMatchObject({ ok: false })
  })

  it('refuses a graph over the limits', () => {
    const nodes = Array.from({ length: 100_001 }, (_, index) => ({ id: `n${index}` }))
    expect(importGraphify(graph(nodes))).toEqual({
      ok: false,
      problems: ['Too many nodes: 100001, at most 100000.'],
    })
  })

  it('leaves out ignored folders, paths outside the repository and non-code nodes', () => {
    const { map } = imported(
      graph([
        { id: 'a', label: 'a.ts', source_file: '/work/repo/src/a.ts', source_location: 'L1' },
        { id: 'b', label: 'b.js', source_file: 'dist/b.js', source_location: 'L1' },
        { id: 'c', label: 'c.ts', source_file: '../c.ts', source_location: 'L1' },
        { id: 'd', label: 'README.md', source_file: 'README.md', file_type: 'document' },
        { id: 'e', label: 'tsconfig.json', source_file: 'tsconfig.json', source_location: 'L1' },
        { id: 'f', label: 'f.ts', source_file: '/elsewhere/f.ts', source_location: 'L1' },
        { id: 'g', label: 'g.ts', source_file: 'pkg/out/g.ts', source_location: 'L1' },
      ]),
      { root: '/work/repo', ignoredFolders: ['dist', 'out'] },
    )
    expect(map.nodes.map((node) => node.key)).toEqual(['src/a.ts'])
  })

  it('cleans names, keeps keys unique and keeps the surest confidence', () => {
    const long = 'x'.repeat(300)
    const { map } = imported(
      graph(
        [
          { id: 'file', label: 'a.ts', source_file: 'a.ts', source_location: 'L1' },
          { id: 'f1', label: 'run()', source_file: 'a.ts', source_location: 'L3' },
          { id: 'f2', label: 'run()', source_file: 'a.ts', source_location: 'L9' },
          { id: 'f3', label: 'run()', source_file: 'a.ts' },
          { id: 'f4', label: 'run()', source_file: 'a.ts' },
          { id: 'v', label: `bad\u0007\nname ${long}`, source_file: 'a.ts', source_location: 'L5' },
        ],
        [
          { source: 'f1', target: 'f2', relation: 'indirect_call', confidence: 'INFERRED' },
          { source: 'f1', target: 'f2', relation: 'calls', confidence: 'EXTRACTED' },
          { source: 'f1', target: 'f1', relation: 'calls', confidence: 'EXTRACTED' },
          { source: 'f1', target: 'gone', relation: 'calls', confidence: 'EXTRACTED' },
          { source: 'file', target: 'f1', relation: 'declares', confidence: 'EXTRACTED' },
        ],
      ),
    )
    expect(map.nodes.map((node) => node.key)).toEqual(
      [
        'a.ts',
        'a.ts#run',
        'a.ts#run@L9',
        'a.ts#run~2',
        'a.ts#run~3',
        `a.ts#bad name ${'x'.repeat(191)}`,
      ].sort(),
    )
    expect(map.nodes.find((node) => node.kind === 'variable')?.name).toHaveLength(200)
    expect(map.edges).toEqual([
      { from: 'a.ts#run', to: 'a.ts#run@L9', kind: 'calls', confidence: 'extracted' },
    ])
  })
})

describe('importGraphify, excluded paths', () => {
  const nodes = [
    { id: 'a', label: 'a.ts', source_file: 'src/a.ts', source_location: 'L1' },
    { id: 'a_run', label: 'run()', source_file: 'src/a.ts', source_location: 'L3' },
    { id: 't', label: 'a.test.ts', source_file: 'src/a.test.ts', source_location: 'L1' },
    { id: 't_it', label: 'check()', source_file: 'src/a.test.ts', source_location: 'L5' },
    {
      id: 'g',
      label: 'api.generated.ts',
      source_file: 'src/api.generated.ts',
      source_location: 'L1',
    },
    { id: 'v', label: 'lib.ts', source_file: 'third_party/lib.ts', source_location: 'L1' },
    { id: 'ui', label: 'button.tsx', source_file: 'src/ui/button.tsx', source_location: 'L1' },
    { id: 'ref_vitest', label: 'ref_vitest', external: true, type: 'external', source_file: '' },
    { id: 'ref_zod', label: 'ref_zod', external: true, type: 'external', source_file: '' },
    // Declared by a manifest, imported by nothing: kept, as before.
    { id: 'ref_luxon', label: 'luxon', file_type: 'concept', source_file: 'package.json' },
  ]
  const links = [
    { source: 'a', target: 'a_run', relation: 'contains', confidence: 'EXTRACTED' },
    { source: 't', target: 't_it', relation: 'contains', confidence: 'EXTRACTED' },
    { source: 't', target: 'a', relation: 'imports_from', confidence: 'EXTRACTED' },
    { source: 't_it', target: 'a_run', relation: 'calls', confidence: 'EXTRACTED' },
    { source: 't', target: 'ref_vitest', relation: 'imports_from', confidence: 'EXTRACTED' },
    { source: 't', target: 'ref_zod', relation: 'imports_from', confidence: 'EXTRACTED' },
    { source: 'a', target: 'ref_zod', relation: 'imports_from', confidence: 'EXTRACTED' },
    { source: 'a', target: 'g', relation: 'imports_from', confidence: 'EXTRACTED' },
    { source: 'a', target: 'v', relation: 'imports_from', confidence: 'EXTRACTED' },
  ]

  it('leaves out tests, generated and vendored code, their edges and what only they import', () => {
    const { map, skipped, excluded } = imported(graph(nodes, links))
    expect(map.nodes.map((node) => node.key)).toEqual([
      'module:luxon',
      'module:zod',
      'src/a.ts',
      'src/a.ts#run',
      'src/ui/button.tsx',
    ])
    expect(map.edges).toEqual([
      { from: 'src/a.ts', to: 'module:zod', kind: 'imports', confidence: 'extracted' },
      { from: 'src/a.ts', to: 'src/a.ts#run', kind: 'contains', confidence: 'extracted' },
    ])
    // The test, its function, the generated and the vendored file; then vitest, only the test used.
    expect(excluded).toBe(4)
    expect(skipped).toEqual({ nodes: 1, edges: 7 })
  })

  it('keeps what include names and leaves out the extra patterns', () => {
    const tests = imported(graph(nodes, links), { include: ['*.test.*'] }).map
    expect(tests.nodes.map((node) => node.key)).toContain('src/a.test.ts#check')
    expect(tests.nodes.map((node) => node.key)).toContain('module:vitest')
    expect(tests.edges).toContainEqual({
      from: 'src/a.test.ts#check',
      to: 'src/a.ts#run',
      kind: 'calls',
      confidence: 'extracted',
    })

    const all = imported(graph(nodes, links), { exclude: [] }).map
    expect(all.nodes).toHaveLength(nodes.length)

    const noUi = imported(graph(nodes, links), { exclude: [...DEFAULT_EXCLUDE, 'src/ui/'] }).map
    expect(noUi.nodes.map((node) => node.key)).not.toContain('src/ui/button.tsx')
  })

  it('keeps code whose folders are named like build output inside a package, and refuses bad patterns', () => {
    const paths = [
      'packages/build/src/index.ts',
      'apps/api/app/coverage/models/policy.ts',
      'apps/api/app/specs/models/spec.ts',
      'apps/api/app/fixtures/x.ts',
      'src/vendor/payments.ts',
      'src/generated/ok.ts',
      'apps/api/build/bin/server.js',
    ]
    const real = graph(
      paths.map((path, index) => ({
        id: `n${index}`,
        label: path.slice(path.lastIndexOf('/') + 1),
        source_file: path,
        source_location: 'L1',
      })),
      [],
    )
    const { map, excluded } = imported(real)
    expect(map.nodes.map((node) => node.key)).toEqual(paths.slice(0, -1).sort())
    expect(excluded).toBe(1)

    for (const pattern of ['', '/', 'a/**/b/', '**/a/b/', '//x']) {
      const result = importGraphify(real, { exclude: [pattern] })
      expect(result.ok, pattern).toBe(false)
    }
    expect(importGraphify(real, { include: ['src/**'] })).toMatchObject({
      ok: false,
      problems: ['Path pattern "src/**": ** is only read at the start, as **/'],
    })
  })

  it('changes nothing in the fixtures, which hold no test', () => {
    for (const name of ['adonis', 'frameworks'] as const) {
      const byDefault = imported(readGraph(name)).map
      expect(imported(readGraph(name), { exclude: [] }).map).toEqual(byDefault)
      // graphify gives no content hash: only an extractor that reads the files sets one.
      expect(byDefault.nodes.some((node) => node.contentHash !== undefined)).toBe(false)
    }
  })
})

describe('importGraphify, import aliases', () => {
  it('finds the aliases of this repository resolved by graphify itself', () => {
    // apps/api imports `#app/...` (package.json `imports`): graphify read them as files.
    const { map } = imported(readGraph('adonis'))
    expect(
      map.edges
        .filter((edge) => edge.from === CONTROLLER && edge.kind === 'imports')
        .map((edge) => edge.to),
    ).toEqual(
      expect.arrayContaining([
        'apps/api/app/projects/models/project.ts',
        'apps/api/app/projects/services/owned-project.ts#findOwnedProject',
        'apps/api/app/projects/validators/projects-input.ts',
      ]),
    )
    expect(map.nodes.some((node) => node.key === 'module:app')).toBe(false)
  })

  // The shapes graphify writes for an alias it did not resolve: an outside "package" named after
  // the specifier's root (`#app/users/x` → `ref_app`, `#config` → `ref_config`), flagged external.
  const file = (id: string, path: string) => ({
    id,
    label: path.slice(path.lastIndexOf('/') + 1),
    source_file: path,
    source_location: 'L1',
  })
  const outside = (id: string) => ({
    id,
    label: id,
    external: true,
    type: 'external',
    source_file: '',
  })
  const imports = (source: string, target: string) => ({
    source,
    target,
    relation: 'imports_from',
    confidence: 'EXTRACTED',
  })
  const unresolved = graph(
    [
      file('c', 'apps/api/app/users/users-controller.ts'),
      file('s', 'apps/api/app/users/users-service.ts'),
      file('k', 'apps/api/config/index.ts'),
      file('l', 'apps/api/lib/slug.ts'),
      file('w', 'apps/web/src/page.ts'),
      file('h', 'apps/web/src/http.ts'),
      outside('ref_app'),
      outside('ref_config'),
      outside('ref_lib'),
      outside('ref_http'),
    ],
    [
      // `#app/users/...`: two files may be meant.
      imports('c', 'ref_app'),
      // `#config`: also the npm package `config`.
      imports('c', 'ref_config'),
      // `#lib/slug`: one file.
      imports('c', 'ref_lib'),
      // From apps/web, where `#app/*` means nothing: a package called `app`.
      imports('w', 'ref_app'),
      // `import http from 'http'`, although `@/http` names `apps/web/src/http.ts`.
      imports('w', 'ref_http'),
    ],
  )
  const aliases = {
    aliases: [
      { scope: 'apps/api', pattern: '#app/*', target: 'apps/api/app/*.js' },
      { scope: 'apps/api', pattern: '#config', target: 'apps/api/config/index.js' },
      { scope: 'apps/api', pattern: '#lib/*', target: 'apps/api/lib/*.js' },
      { scope: 'apps/web', pattern: '@/*', target: 'apps/web/src/*' },
    ],
  }

  it('without aliases, keeps them as outside packages, as before', () => {
    const { map } = imported(unresolved)
    expect(map.nodes.filter((node) => node.kind === 'module').map((node) => node.key)).toEqual([
      'module:app',
      'module:config',
      'module:http',
      'module:lib',
    ])
  })

  it('links the import that names one file, drops the one that names several, keeps packages', () => {
    const { map, skipped } = imported(unresolved, { aliases })
    const edge = (from: string, to: string) => ({
      from,
      to,
      kind: 'imports',
      confidence: 'extracted',
    })
    expect(map.edges).toEqual([
      edge('apps/api/app/users/users-controller.ts', 'apps/api/lib/slug.ts'),
      edge('apps/api/app/users/users-controller.ts', 'module:config'),
      edge('apps/web/src/page.ts', 'module:app'),
      edge('apps/web/src/page.ts', 'module:http'),
    ])
    // `lib` was only the alias: no outside package any more. The others are still packages.
    expect(map.nodes.filter((node) => node.kind === 'module').map((node) => node.key)).toEqual([
      'module:app',
      'module:config',
      'module:http',
    ])
    expect(skipped.edges).toBe(1)
  })
})

describe('defaultGraphifyIgnore', () => {
  it('writes the folders that hold at any depth as gitignore does, one per line', () => {
    const lines = defaultGraphifyIgnore().split('\n')
    expect(lines).toContain('node_modules/')
    expect(lines).toContain('.adonisjs/')
    expect(lines).toContain('graphify-out/')
    // Tests are read by graphify: `include` may keep them.
    expect(lines).not.toContain('tests/')
  })

  it('anchors the folders of a package root to each package, never at any depth', () => {
    const lines = defaultGraphifyIgnore(['', 'apps/api']).split('\n')
    expect(lines).toEqual(
      expect.arrayContaining(['/dist/', '/build/', '/apps/api/dist/', '/vendor/']),
    )
    expect(lines).not.toContain('dist/')
    expect(lines).not.toContain('build/')
    expect(defaultGraphifyIgnore().split('\n')).not.toContain('/apps/api/dist/')
  })

  it('writes no package folder that gitignore would read as a rule, a pattern or an escape', () => {
    const hostile = [
      'a\n!secret',
      'b c',
      'x*',
      'y?',
      '[z]',
      '!neg',
      '#c',
      'back\\slash',
      'u\u202ev',
    ]
    const lines = defaultGraphifyIgnore(['', 'apps/ok', ...hostile]).split('\n')
    expect(lines).toContain('/apps/ok/dist/')
    expect(lines.filter((line) => line.startsWith('/') && line.endsWith('/dist/'))).toEqual([
      '/dist/',
      '/apps/ok/dist/',
    ])
    expect(lines).not.toContain('!secret/dist/')
  })
})

describe('cleanName', () => {
  it('turns every control, format and separator character into a space', () => {
    expect(cleanName('Users\u202eController')).toBe('Users Controller')
    expect(cleanName('a\u200b\u200bb\u2028c\u0085d\ufeff')).toBe('a b c d')
    expect(cleanName('Café 中文')).toBe('Café 中文')
  })

  it('leaves out a graphify file whose path holds a bidi override, and keeps the others', () => {
    const map = imported(
      graph([
        { id: 'a', label: 'a.ts', source_file: 'src/a.ts', file_type: 'code' },
        { id: 'b', label: 'b.ts', source_file: 'src/\u202eb.ts', file_type: 'code' },
      ]),
    )
    expect(map.map.nodes.map((node) => node.key)).toEqual(['src/a.ts'])
  })
})
