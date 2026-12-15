import { describe, expect, it } from 'vitest'
import { lucidTableName } from './adonis/models.ts'
import { extractFromRepository, readFileFacts } from './extract.ts'
import { EXTRACT_LIMITS } from './limits.ts'
import { linkFacts } from './link.ts'
import { MapBuilder } from './merge.ts'
import { readLayout } from './project.ts'
import { emptySkipCounts } from './repository.ts'

/**
 * Small files written to make one step of the extractor blow up in time or memory (the probes of
 * the security review): each is run bounded, in wall time and in heap growth.
 */

const MB = 1024 * 1024

/**
 * CI runs every package's tests at once on a shared runner, where a step measured ten times
 * slower than on a quiet machine: the time bounds are loosened there. What they guard against
 * grows by orders of magnitude, so it still fails.
 */
const TIME_SLACK = process.env.CI ? 5 : 1

/** Runs `fn`, fails when it takes more than `ms` or grows the heap by more than `mb`. */
function bounded<T>(fn: () => T, { ms, mb }: { ms: number; mb: number }): T {
  const heap = process.memoryUsage().heapUsed
  const started = performance.now()
  const result = fn()
  const elapsed = performance.now() - started
  const grown = (process.memoryUsage().heapUsed - heap) / MB
  expect(elapsed, 'milliseconds').toBeLessThan(ms * TIME_SLACK)
  expect(grown, 'heap growth in MB').toBeLessThan(mb)
  return result
}

const ROUTER = `import router from '@adonisjs/core/services/router'\n`

describe('tsconfig extends (I1)', () => {
  it('resolves each config once: twenty parents per extends, eight deep, stay instant', () => {
    // Every config extends the next one twenty times: without a cache, 20^8 reads.
    const parents = (target: string) => JSON.stringify(Array.from({ length: 20 }, () => target))
    const files = Array.from({ length: 9 }, (_, depth) => ({
      path: depth === 0 ? 'tsconfig.json' : `tsconfig.${depth}.json`,
      text:
        depth === 8
          ? '{ "compilerOptions": { "paths": { "#x/*": ["./x/*"] } } }'
          : `{ "extends": ${parents(`./tsconfig.${depth + 1}.json`)} }`,
    }))
    const layout = bounded(() => readLayout(files), { ms: 500, mb: 50 })
    expect(layout.aliases.map((alias) => alias.pattern)).toEqual(['#x/*'])
  })

  it('stops at a cycle, at extendsParents per extends and at extendsHops per layout', () => {
    const cycle = [
      { path: 'tsconfig.json', text: '{ "extends": ["./tsconfig.a.json"] }' },
      { path: 'tsconfig.a.json', text: '{ "extends": ["./tsconfig.json", "./tsconfig.a.json"] }' },
    ]
    expect(bounded(() => readLayout(cycle).aliases, { ms: 200, mb: 20 })).toEqual([])

    // The paths are only in the 17th parent: past `extendsParents`, never read.
    const empties = Array.from(
      { length: EXTRACT_LIMITS.extendsParents },
      () => './tsconfig.empty.json',
    )
    const many = [
      {
        path: 'tsconfig.json',
        text: `{ "extends": ${JSON.stringify([...empties, './tsconfig.paths.json'])} }`,
      },
      { path: 'tsconfig.empty.json', text: '{}' },
      {
        path: 'tsconfig.paths.json',
        text: '{ "compilerOptions": { "paths": { "#p/*": ["./p/*"] } } }',
      },
    ]
    expect(readLayout(many).aliases).toEqual([])

    // Two folders of one hop each, with one hop allowed in all: the second is not followed.
    const hops = [
      { path: 'a/tsconfig.json', text: '{ "extends": "../tsconfig.base.json" }' },
      { path: 'b/tsconfig.json', text: '{ "extends": "../tsconfig.other.json" }' },
      {
        path: 'tsconfig.base.json',
        text: '{ "compilerOptions": { "paths": { "#a/*": ["a/*"] } } }',
      },
      {
        path: 'tsconfig.other.json',
        text: '{ "compilerOptions": { "paths": { "#b/*": ["b/*"] } } }',
      },
    ]
    const layout = readLayout(hops, { ...EXTRACT_LIMITS, extendsHops: 1 })
    expect(layout.aliases.map((alias) => alias.pattern)).toEqual(['#a/*'])
  })
})

describe('time budget (I3)', () => {
  it('skips a class name of 900 000 capitals before any pattern runs on it', () => {
    const name = 'A'.repeat(900_000)
    const text = `import { BaseModel } from '@adonisjs/lucid/orm'\nexport default class ${name} extends BaseModel {}\n`
    const result = bounded(
      () =>
        extractFromRepository({
          files: [
            { path: 'package.json', text: '{"name":"app"}' },
            { path: 'app/models/x.ts', text },
          ],
          skipped: emptySkipCounts(),
          bytes: text.length,
        }),
      { ms: 3000, mb: 300 },
    )
    expect(result.ok && result.stats.found.models).toBe(0)
    expect(bounded(() => lucidTableName(name), { ms: 50, mb: 10 })).toBeUndefined()
    expect(lucidTableName('CodeMap')).toBe('code_maps')
  })

  it('stops reading a file when the deadline passes during its walk, and keeps none of it', () => {
    // About 300 000 nodes: far more than one clock check apart.
    const lines = Array.from({ length: 40_000 }, (_, i) => `export const v${i} = [1, 2, 3]`)
    const text = `import router from '@adonisjs/core/services/router'\nrouter.get('/a', () => 'x')\n${lines.join('\n')}\n`
    // Most of the time is the parse of the whole file, which comes before the walk and runs
    // twice slower on CI runners than on a workstation: the bound leaves room for it.
    const read = bounded(() => readFileFacts('start/routes.ts', text, EXTRACT_LIMITS, Date.now()), {
      ms: 10_000,
      mb: 400,
    })
    expect(read.failure).toBe('time')
    expect(read.file.facts).toBeUndefined()
  }, 30_000)

  it('links no file once the deadline passed, and counts the files it left', () => {
    const text = `import router from '@adonisjs/core/services/router'\nrouter.get('/a', () => 'x')\n`
    const read = readFileFacts('start/routes.ts', text)
    const builder = new MapBuilder({
      header: { version: 2, extractor: { name: 'x', version: '1' }, nodeCount: 0, edgeCount: 0 },
      nodes: [],
      edges: [],
    })
    const linked = linkFacts(builder, readLayout([]), [read.file], {
      hashMinBytes: EXTRACT_LIMITS.hashMinBytes,
      deadline: 0,
    })
    expect(linked.unlinked).toBe(1)
    expect(linked.counts.routes).toBe(0)
  })

  it('counts a file the extraction had no time left for as over the limit', () => {
    const files = [
      { path: 'package.json', text: '{"name":"app"}' },
      { path: 'start/routes.ts', text: `${ROUTER}router.get('/a', () => 'x')\n` },
    ]
    const late = extractFromRepository({ files, skipped: emptySkipCounts(), bytes: 0 }, {}, 0)
    expect(late.ok && late.stats.skipped.overLimit).toBe(1)
    expect(late.ok && late.map.nodes.filter((node) => node.kind === 'route')).toEqual([])
  })
})

describe('route amplification (I2)', () => {
  it("reads `$'` in a .params() name as text, and drops a route that grows too long", () => {
    // With a replacement string, each property doubles the path: 46 million characters at 22.
    const props = Array.from({ length: 24 }, () => `a: "y$'"`).join(', ')
    const text = `${ROUTER}router.resource('a.b', () => import('#c/b')).params({ ${props} })\n`
    const { file } = bounded(() => readFileFacts('start/routes.ts', text), { ms: 500, mb: 50 })
    const paths = (file.facts?.routes ?? []).map((route) => route.path)
    expect(paths).toContain("/a/:y$'/b")
    expect(Math.max(...paths.map((path) => path.length))).toBeLessThan(100)

    const legit = `${ROUTER}router.resource('users.photos', () => import('#c/p')).only(['index']).params({ users: 'u$1' })\n`
    expect(readFileFacts('start/routes.ts', legit).file.facts?.routes.map((r) => r.path)).toEqual([
      '/users/:u$1/photos',
    ])
  })

  it('drops a route whose path passes CODE_MAP_LIMITS.routePath, and counts it', () => {
    const text = `${ROUTER}router.get('/${'a'.repeat(3000)}', () => 'x')\nrouter.get('/ok', () => 'x')\n`
    const { file } = readFileFacts('start/routes.ts', text)
    expect(file.facts?.routes.map((route) => route.path)).toEqual(['/ok'])
    expect(file.facts?.droppedRoutes).toBe(1)
  })

  it('keeps each middleware name once and at most middlewarePerRoute per route', () => {
    // 4 000 routes in a group using 10 000 names: 40 million entries without a cap.
    const body = Array.from({ length: 4000 }, (_, i) => `router.get('/r${i}', () => 'x')`).join(
      '\n',
    )
    const names = Array.from({ length: 10_000 }, (_, i) => `middleware.m${i % 5000}()`).join(',')
    const text = `${ROUTER}import { middleware } from '#start/kernel'\nrouter.group(() => {\n${body}\n}).use([${names}])\n`
    const { file } = bounded(() => readFileFacts('start/routes.ts', text), { ms: 3000, mb: 300 })
    const routes = file.facts?.routes ?? []
    expect(routes).toHaveLength(4000)
    for (const route of routes) {
      expect(route.middleware.length).toBe(EXTRACT_LIMITS.middlewarePerRoute)
      expect(new Set(route.middleware).size).toBe(route.middleware.length)
    }
  })

  it('keeps at most routesPerFile routes of a file, and counts the others', () => {
    const body = Array.from({ length: 30 }, (_, i) => `router.get('/r${i}', () => 'x')`).join('\n')
    const { routes, droppedRoutes } = (() => {
      const read = readFileFacts('start/routes.ts', `${ROUTER}${body}\n`, {
        ...EXTRACT_LIMITS,
        routesPerFile: 20,
      })
      return {
        routes: read.file.facts?.routes ?? [],
        droppedRoutes: read.file.facts?.droppedRoutes,
      }
    })()
    expect(routes).toHaveLength(20)
    expect(droppedRoutes).toBe(10)
  })
})
