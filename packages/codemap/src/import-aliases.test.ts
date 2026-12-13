import { describe, expect, it } from 'vitest'

import { aliasResolver, importAliasesFrom, unresolvedImportLabels } from './import-aliases.ts'
import { readGraph } from './test-fixtures.ts'

describe('importAliasesFrom', () => {
  it('reads tsconfig paths and package.json imports into repository paths', () => {
    const aliases = importAliasesFrom({
      tsconfigs: [
        // apps/web: `paths` without `baseUrl` read from the tsconfig's folder.
        {
          folder: 'apps/web',
          config: { compilerOptions: { paths: { '@/*': ['./src/*', './generated/*'] } } },
        },
        {
          folder: 'packages/ui',
          config: {
            compilerOptions: { baseUrl: 'src', paths: { '~/*': ['*'], lib: ['lib/index.ts'] } },
          },
        },
        // Ignored: no paths, a catch-all, a target outside the repository, two stars.
        { folder: '', config: { compilerOptions: { strict: true } } },
        { folder: 'a', config: { compilerOptions: { paths: { '*': ['./src/*'] } } } },
        { folder: 'b', config: { compilerOptions: { paths: { '@x/*': ['../../out/*'] } } } },
        { folder: 'c', config: { compilerOptions: { paths: { '@y/*/*': ['./*/*'] } } } },
        { folder: 'd', config: 'not an object' },
      ],
      packages: [
        {
          folder: 'apps/api',
          manifest: {
            imports: {
              '#app/*': './app/*.js',
              '#config': { types: './config/index.d.ts', default: './config/index.js' },
              '#dep': 'some-package',
              'not-an-import': './x.js',
            },
            dependencies: { '@adonisjs/core': '7.0.0', luxon: '3.7.2' },
            devDependencies: { typescript: '6.0.3', luxon: '3.7.2' },
          },
        },
        { folder: 'apps/web', manifest: { peerDependencies: { react: '19.2.0' } } },
      ],
    })
    expect(aliases).toEqual({
      aliases: [
        { scope: 'apps/api', pattern: '#app/*', target: 'apps/api/app/*.js' },
        { scope: 'apps/api', pattern: '#config', target: 'apps/api/config/index.d.ts' },
        { scope: 'apps/web', pattern: '@/*', target: 'apps/web/src/*' },
        { scope: 'packages/ui', pattern: 'lib', target: 'packages/ui/src/lib/index.ts' },
        { scope: 'packages/ui', pattern: '~/*', target: 'packages/ui/src/*' },
      ],
      dependencies: ['@adonisjs/core', 'luxon', 'react', 'typescript'],
    })
  })
})

describe('unresolvedImportLabels', () => {
  it('gives the labels graphify writes for the imports it could not resolve', () => {
    // The imports of `fixtures/frameworks/src` and the labels graphify gave them there.
    const graph = readGraph('frameworks') as { nodes: { id: string; label?: string }[] }
    const labels = new Set(graph.nodes.map((node) => node.label ?? node.id))
    for (const specifier of [
      '@adonisjs/core/ace',
      '@nestjs/common',
      'bullmq',
      'express',
      '@nemoventures/adonis-jobs',
    ]) {
      expect(labels.has(unresolvedImportLabels(specifier)[0] as string), specifier).toBe(true)
    }
    // An alias graphify knew but whose file it did not find keeps the whole specifier.
    expect(unresolvedImportLabels('@/lib/other')).toEqual(['ref_lib', 'ref_lib_other'])
    expect(unresolvedImportLabels('#app/users/users-service')).toEqual([
      'ref_app',
      'ref_app_users_users_service',
    ])
    expect(unresolvedImportLabels('~/lib/format')).toEqual(['ref', 'ref_lib_format'])
  })
})

describe('aliasResolver', () => {
  const files = [
    'apps/api/app/users/users-service.ts',
    'apps/api/app/users/users-controller.ts',
    'apps/api/config/index.ts',
    'apps/web/src/lib/format.ts',
    'apps/web/src/components/button/index.tsx',
    'apps/web/src/http.ts',
    'apps/web/src/crypto/hash.ts',
    'apps/web/src/luxon/dates.ts',
  ]
  const resolve = aliasResolver(
    {
      aliases: [
        { scope: 'apps/api', pattern: '#app/*', target: 'apps/api/app/*.js' },
        { scope: 'apps/api', pattern: '#config', target: 'apps/api/config/index.d.ts' },
        { scope: 'apps/web', pattern: '@/*', target: 'apps/web/src/*' },
        { scope: '', pattern: '@/*', target: 'src/*' },
      ],
      dependencies: ['luxon'],
    },
    files,
  )

  it('names every file an unresolved import may stand for, from where it is imported', () => {
    const importer = 'apps/api/app/users/users-controller.ts'
    expect(resolve(importer, 'ref_app')).toEqual([
      'apps/api/app/users/users-controller.ts',
      'apps/api/app/users/users-service.ts',
    ])
    expect(resolve(importer, 'ref_app_users_users_service')).toEqual([
      'apps/api/app/users/users-service.ts',
    ])
    // The alias of apps/api does not hold in apps/web, and the nearest `@/*` wins.
    expect(resolve('apps/web/src/page.ts', 'ref_app')).toEqual([])
    expect(resolve('apps/web/src/page.ts', 'ref_lib')).toEqual(['apps/web/src/lib/format.ts'])
    expect(resolve('apps/web/src/page.ts', 'ref_components_button')).toEqual([
      'apps/web/src/components/button/index.tsx',
    ])
    expect(resolve('apps/web/src/page.ts', 'ref_zod')).toEqual([])
  })

  it('never reads as an alias what may be a package', () => {
    const page = 'apps/web/src/page.ts'
    // `import http from 'http'` and `@/http` both read `ref_http`: the built-in wins.
    expect(resolve(page, 'ref_http')).toEqual([])
    // `#config` reads `ref_config`, like the npm package `config`: one segment once `#` is gone.
    expect(resolve('apps/api/app/users/users-controller.ts', 'ref_config')).toEqual([])
    // `@/crypto/hash` has a root label `ref_crypto`, the built-in's; its full label is safe.
    expect(resolve(page, 'ref_crypto')).toEqual([])
    expect(resolve(page, 'ref_crypto_hash')).toEqual(['apps/web/src/crypto/hash.ts'])
    expect(resolve(page, 'ref_node_crypto')).toEqual([])
    // A declared dependency: `luxon` is a package, not `@/luxon/dates`.
    expect(resolve(page, 'ref_luxon')).toEqual([])
    expect(resolve(page, 'ref_luxon_dates')).toEqual(['apps/web/src/luxon/dates.ts'])
  })
})
