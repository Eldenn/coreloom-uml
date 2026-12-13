import { describe, expect, it } from 'vitest'
import { readFileFacts } from './extract.ts'
import { EXTRACT_LIMITS } from './limits.ts'
import { readLayout } from './project.ts'

/**
 * Small files written to make one step of the extractor blow up in time or memory (the probes of
 * the security review): each is run bounded, in wall time and in heap growth.
 */

const MB = 1024 * 1024

/** Runs `fn`, fails when it takes more than `ms` or grows the heap by more than `mb`. */
function bounded<T>(fn: () => T, { ms, mb }: { ms: number; mb: number }): T {
  const heap = process.memoryUsage().heapUsed
  const started = performance.now()
  const result = fn()
  const elapsed = performance.now() - started
  const grown = (process.memoryUsage().heapUsed - heap) / MB
  expect(elapsed, 'milliseconds').toBeLessThan(ms)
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
