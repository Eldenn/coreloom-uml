import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { extractCodeMap } from './extract.ts'
import { EXTRACT_LIMITS } from './limits.ts'
import { readLayout } from './project.ts'
import { readRepository } from './repository.ts'

/**
 * A repository written to hurt the extractor: a 10 MB file, expressions nested past what a
 * parser's stack holds and past what the readers walk, symbolic links out of the root (to a file
 * and to a folder holding routes), a tsconfig extending files outside the root, folders nested
 * past `folderDepth` and a binary file. All of it is skipped or bounded, and nothing outside the
 * root is read.
 */

const ROUTES = `import router from '@adonisjs/core/services/router'
router.get('/kept', [() => import('#app/kept/controllers/kept-controller'), 'show'])
`
const STOLEN = `import router from '@adonisjs/core/services/router'
router.get('/stolen', [() => import('#app/x/controllers/x-controller'), 'show'])
`

let base: string
let root: string
let outside: string

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'code-extract-hostile-'))
  root = join(base, 'repo')
  outside = join(base, 'outside')
  await mkdir(join(outside, 'folder'), { recursive: true })
  await writeFile(join(outside, 'routes.ts'), STOLEN)
  await writeFile(join(outside, 'folder', 'routes.ts'), STOLEN)
  await writeFile(
    join(outside, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { paths: { '#stolen/*': ['./stolen/*'] } } }),
  )

  const api = join(root, 'apps', 'api')
  await mkdir(join(api, 'start'), { recursive: true })
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'hostile', private: true }))
  await writeFile(
    join(api, 'package.json'),
    JSON.stringify({
      name: 'api',
      imports: { '#app/*': './app/*.js' },
      dependencies: { '@adonisjs/core': '7.0.0' },
    }),
  )
  await writeFile(join(api, 'start', 'routes.ts'), ROUTES)
  await writeFile(
    join(api, 'tsconfig.json'),
    JSON.stringify({ extends: [join(outside, 'tsconfig.json'), '../../../outside/tsconfig.json'] }),
  )
  // 10 MB of valid code.
  await writeFile(
    join(api, 'big.ts'),
    'export const a = 1\n'.repeat(Math.ceil((10 * 1024 * 1024) / 19)),
  )
  // Past the parser's stack: refused by the parser.
  await writeFile(
    join(api, 'deep.ts'),
    `export const x = ${'('.repeat(50_000)}1${')'.repeat(50_000)}\n`,
  )
  // Parsed, but deeper than the readers walk.
  await writeFile(join(api, 'nested.ts'), `export const y = ${'['.repeat(300)}${']'.repeat(300)}\n`)
  await writeFile(join(api, 'binary.ts'), Buffer.from([0x63, 0x6f, 0x00, 0x6e, 0x73, 0x74]))
  await symlink(join(outside, 'routes.ts'), join(api, 'start', 'stolen.ts'))
  await symlink(join(outside, 'folder'), join(api, 'linked'))
  let folder = join(api, 'app')
  for (let depth = 0; depth < EXTRACT_LIMITS.folderDepth + 4; depth += 1)
    folder = join(folder, `d${depth}`)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'too-deep.ts'), STOLEN)
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

describe('file names a map cannot hold (S1)', () => {
  it('skips and counts them, so the map is still accepted, in bounded time', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'code-extract-names-'))
    try {
      await writeFile(
        join(folder, 'package.json'),
        '{"name":"names","dependencies":{"@adonisjs/core":"7.0.0"}}',
      )
      await mkdir(join(folder, 'app'))
      await writeFile(
        join(folder, 'app', 'ok.ts'),
        "import router from '@adonisjs/core/services/router'\nrouter.get('/ok', () => 'x')\n",
      )
      for (const name of [
        'line\nbreak.ts',
        'bidi\u202ets.ts',
        'back\\slash.ts',
        'zero\u200bwidth.ts',
      ]) {
        await writeFile(join(folder, 'app', name), 'export const x = 1\n')
      }
      // A package folder longer than a key's scope: its manifest is not read.
      const deep = join(folder, 'p'.repeat(200), 'q'.repeat(200), 'r'.repeat(200))
      await mkdir(deep, { recursive: true })
      await writeFile(join(deep, 'package.json'), '{"name":"deep"}')

      const started = performance.now()
      const result = await extractCodeMap(folder)
      expect(performance.now() - started).toBeLessThan(5_000)
      if (!result.ok) throw new Error(result.problems.join('\n'))
      expect(result.stats.skipped.unreadable).toBe(5)
      const routes = result.map.nodes.filter((node) => node.kind === 'route')
      expect(routes.map((node) => node.path)).toEqual(['app/ok.ts'])
      expect(result.map.nodes.filter((node) => node.kind === 'app')).toHaveLength(1)
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })
})

describe('a hostile repository', () => {
  it('is read within the limits, links never followed, nothing outside the root read', async () => {
    const started = performance.now()
    const repository = await readRepository(root)
    expect(performance.now() - started).toBeLessThan(5_000)
    const paths = repository.files.map((file) => file.path)
    expect(paths).toContain('apps/api/start/routes.ts')
    expect(paths).not.toContain('apps/api/big.ts')
    expect(paths).not.toContain('apps/api/start/stolen.ts')
    expect(paths.some((path) => path.startsWith('apps/api/linked/'))).toBe(false)
    expect(paths.some((path) => path.endsWith('too-deep.ts'))).toBe(false)
    expect(repository.files.some((file) => file.text.includes('/stolen'))).toBe(false)
    expect(repository.skipped).toMatchObject({ tooLarge: 1, links: 2, tooDeep: 1, unreadable: 1 })
  })

  it('never follows a tsconfig extends out of the root', async () => {
    const layout = readLayout((await readRepository(root)).files)
    expect(layout.aliases.map((alias) => alias.pattern)).toEqual(['#app/*'])
  })

  it('still maps what it can read, with the rest counted, in bounded time', async () => {
    const started = performance.now()
    const result = await extractCodeMap(root)
    expect(performance.now() - started).toBeLessThan(10_000)
    if (!result.ok) throw new Error(result.problems.join('\n'))
    const routes = result.map.nodes.filter((node) => node.kind === 'route').map((node) => node.name)
    expect(routes).toEqual(['GET /kept'])
    expect(result.stats.unparsed.depth).toBe(1)
    expect(result.stats.truncated).toBe(1)
    expect(result.stats.skipped).toMatchObject({ tooLarge: 1, links: 2, tooDeep: 1, unreadable: 1 })
  })

  it('stops at the file count, the byte budget and the clock, and counts what it left', async () => {
    const files = await readRepository(root, { limits: { ...EXTRACT_LIMITS, files: 2 } })
    expect(files.files.length).toBeLessThanOrEqual(2)
    expect(files.skipped.overLimit).toBeGreaterThan(0)
    const bytes = await readRepository(root, { limits: { ...EXTRACT_LIMITS, totalBytes: 100 } })
    expect(bytes.bytes).toBeLessThanOrEqual(100)
    const late = await extractCodeMap(root, { limits: { ...EXTRACT_LIMITS, totalMs: 0 } })
    expect(late.ok && late.map.nodes.filter((node) => node.kind === 'route')).toEqual([])
    expect(late.ok && late.stats.skipped.overLimit).toBeGreaterThan(0)
  })
})
