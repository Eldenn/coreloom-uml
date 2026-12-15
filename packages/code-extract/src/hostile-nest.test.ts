import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { extractCodeMap, extractFromRepository, readFileFacts } from './extract.ts'
import { EXTRACT_LIMITS, type ExtractLimits } from './limits.ts'
import { readPrismaSchema } from './prisma/schema.ts'
import { emptySkipCounts, readRepository } from './repository.ts'

/**
 * The hostile inputs of PR 1 (`hostile.test.ts`, `hostile-input.test.ts`), aimed at the NestJS,
 * TypeORM and Prisma readers: a 10 MB file, expressions nested past the parser's stack and past
 * what the readers walk, symbolic links out of the root, decorators written to multiply what
 * the readers build, and a 10 MB `schema.prisma`. Each is skipped or bounded, in time and heap.
 */

const MB = 1024 * 1024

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

const NEST = `import { Controller, Get, Post, UseGuards } from '@nestjs/common'\n`
const NEST_MANIFEST = JSON.stringify({
  name: 'api',
  dependencies: { '@nestjs/core': '11.1.6', typeorm: '0.3.26', prisma: '6.16.2' },
})

const KEPT = `${NEST}@Controller('kept')
export class KeptController {
  @Get()
  index() {
    return []
  }
}
`
const STOLEN = `${NEST}@Controller('stolen')
export class StolenController {
  @Get()
  index() {
    return []
  }
}
`
const STOLEN_SCHEMA = 'model Stolen {\n  id Int @id\n}\n'

let base: string
let root: string

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'code-extract-hostile-nest-'))
  root = join(base, 'repo')
  const outside = join(base, 'outside')
  await mkdir(join(outside, 'folder'), { recursive: true })
  await writeFile(join(outside, 'stolen.controller.ts'), STOLEN)
  await writeFile(join(outside, 'folder', 'stolen.controller.ts'), STOLEN)
  await writeFile(join(outside, 'schema.prisma'), STOLEN_SCHEMA)

  await mkdir(join(root, 'src'), { recursive: true })
  await mkdir(join(root, 'prisma'), { recursive: true })
  await writeFile(join(root, 'package.json'), NEST_MANIFEST)
  await writeFile(join(root, 'src', 'kept.controller.ts'), KEPT)
  // 10 MB of controller code: skipped unread.
  const route = '  @Get("x")\n  x() {}\n'
  await writeFile(
    join(root, 'src', 'big.controller.ts'),
    `${NEST}@Controller('big')\nexport class Big {\n${route.repeat(Math.ceil((10 * MB) / route.length))}}\n`,
  )
  // A decorator argument nested past the parser's stack, and one past what the readers walk.
  await writeFile(
    join(root, 'src', 'deep.controller.ts'),
    `${NEST}@Controller(${'('.repeat(50_000)}'deep'${')'.repeat(50_000)})\nexport class Deep {}\n`,
  )
  await writeFile(
    join(root, 'src', 'nested.controller.ts'),
    `${NEST}@Controller('nested')\nexport class Nested {\n  @Get(${'['.repeat(300)}${']'.repeat(300)})\n  x() {}\n}\n`,
  )
  await writeFile(join(root, 'prisma', 'schema.prisma'), 'model Kept {\n  id Int @id\n}\n')
  // Links out of the root: a controller, a folder of them, a schema.
  await symlink(join(outside, 'stolen.controller.ts'), join(root, 'src', 'stolen.controller.ts'))
  await symlink(join(outside, 'folder'), join(root, 'src', 'linked'))
  await symlink(join(outside, 'schema.prisma'), join(root, 'prisma', 'stolen.prisma'))
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

describe('a hostile NestJS repository', () => {
  it('is read within the limits, no link followed, nothing outside the root read', async () => {
    const started = performance.now()
    const repository = await readRepository(root)
    expect(performance.now() - started).toBeLessThan(5_000)
    const paths = repository.files.map((file) => file.path)
    expect(paths).toContain('src/kept.controller.ts')
    expect(paths).toContain('prisma/schema.prisma')
    expect(paths).not.toContain('src/big.controller.ts')
    expect(paths).not.toContain('src/stolen.controller.ts')
    expect(paths).not.toContain('prisma/stolen.prisma')
    expect(paths.some((path) => path.startsWith('src/linked/'))).toBe(false)
    expect(repository.files.some((file) => /stolen/i.test(file.text))).toBe(false)
    expect(repository.skipped).toMatchObject({ tooLarge: 1, links: 3 })
  })

  it('maps what it can read, with the rest counted, in bounded time', async () => {
    const started = performance.now()
    const result = await extractCodeMap(root)
    expect(performance.now() - started).toBeLessThan(10_000)
    if (!result.ok) throw new Error(result.problems.join('\n'))
    const names = (kind: string) =>
      result.map.nodes.filter((node) => node.kind === kind).map((node) => node.name)
    expect(names('route')).toEqual(['GET /kept'])
    expect(names('table')).toEqual(['Kept'])
    expect(result.stats.unparsed.depth).toBe(1)
    expect(result.stats.truncated).toBe(1)
    expect(result.stats.skipped).toMatchObject({ tooLarge: 1, links: 3 })
  })
})

describe('pathological decorators', () => {
  it('refuses a controller of many prefixes by a method of many paths before building them', () => {
    const many = (n: number) => `[${Array.from({ length: n }, (_, i) => `'p${i}'`).join(', ')}]`
    // 3 000 × 3 000 = 9 million routes without the count first.
    const text = `${NEST}@Controller(${many(3000)})\nexport class C {\n  @Get(${many(3000)})\n  x() {}\n  @Post('ok')\n  y() {}\n}\n`
    const { file } = bounded(() => readFileFacts('src/c.controller.ts', text), {
      ms: 3000,
      mb: 300,
    })
    expect(file.facts?.routes).toHaveLength(3000)
    expect(file.facts?.routes.every((route) => route.method === 'POST')).toBe(true)
    expect(file.facts?.droppedRoutes).toBe(9_000_000)
  })

  it('drops a route whose prefix and path grow past a route path, before joining them', () => {
    const paths = `[${Array.from({ length: 4000 }, () => "'x'").join(', ')}]`
    const text = `${NEST}@Controller('${'a'.repeat(600)}')\nexport class C {\n  @Get(${paths})\n  x() {}\n}\n`
    const { file } = bounded(() => readFileFacts('src/c.controller.ts', text), {
      ms: 2000,
      mb: 100,
    })
    expect(file.facts?.routes).toEqual([])
    expect(file.facts?.droppedRoutes).toBe(4000)
  })

  it('keeps each guard once and at most middlewarePerRoute per route, global ones too', () => {
    const guards = Array.from({ length: 10_000 }, (_, i) => `G${i % 5000}`).join(', ')
    const imports = Array.from({ length: 5000 }, (_, i) => `G${i}`).join(', ')
    const methods = Array.from({ length: 2000 }, (_, i) => `  @Get('r${i}')\n  m${i}() {}`).join(
      '\n',
    )
    const providers = Array.from(
      { length: 5000 },
      (_, i) => `{ provide: APP_GUARD, useClass: G${i} }`,
    )
    const text = `${NEST}import { APP_GUARD } from '@nestjs/core'\nimport { ${imports} } from './guards'\n@Controller('c')\n@UseGuards(${guards})\nexport class C {\n${methods}\n}\nexport const providers = [${providers.join(', ')}]\n`
    const { file } = bounded(() => readFileFacts('src/c.controller.ts', text), {
      ms: 5000,
      mb: 400,
    })
    const routes = file.facts?.routes ?? []
    expect(routes).toHaveLength(2000)
    for (const route of routes) {
      expect(route.guards).toHaveLength(EXTRACT_LIMITS.middlewarePerRoute)
    }
    expect(file.facts?.nest?.globalGuards).toHaveLength(EXTRACT_LIMITS.middlewarePerRoute)
  })

  it('reads an entity of a class name of 900 000 capitals in bounded time, and keeps none', () => {
    const name = 'A'.repeat(900_000)
    const text = `import { Entity, Column } from 'typeorm'\n@Entity()\nexport class ${name} {\n  @Column() x: string\n}\n`
    const result = bounded(
      () =>
        extractFromRepository({
          files: [
            { path: 'package.json', text: NEST_MANIFEST },
            { path: 'src/x.entity.ts', text },
          ],
          skipped: emptySkipCounts(),
          bytes: text.length,
        }),
      { ms: 3000, mb: 300 },
    )
    expect(result.ok && result.stats.found.tables).toBe(0)
  })
})

describe('re-exports', () => {
  it('links a controller of 5 000 routes in time linear in its methods', () => {
    // Each method's node looked up among all the file's declarations would be 25 million steps.
    const methods = Array.from({ length: 5000 }, (_, i) => `  @Get('r${i}')\n  m${i}() {}`)
    const text = `${NEST}@Controller('c')\nexport class C {\n${methods.join('\n')}\n}\n`
    const files = [
      { path: 'package.json', text: NEST_MANIFEST },
      { path: 'src/c.controller.ts', text },
    ]
    const result = bounded(
      () => extractFromRepository({ files, skipped: emptySkipCounts(), bytes: 0 }),
      { ms: 4000, mb: 400 },
    )
    expect(result.ok && result.stats.found.routes).toBe(5000)
  }, 30_000)
  it('walks a web of barrels once per name, cycles included, in bounded time', () => {
    // 300 barrels each passing on 32 others: without the memo, 32^4 walks per reference.
    const files = [{ path: 'package.json', text: NEST_MANIFEST }]
    for (let i = 0; i < 300; i += 1) {
      const stars = Array.from(
        { length: 32 },
        (_, j) => `export * from './b${(i * 7 + j + 1) % 300}'`,
      )
      files.push({ path: `src/b${i}.ts`, text: stars.join('\n') })
    }
    // 2 000 routes, each taking a DTO no file declares, imported through the first barrel.
    const names = Array.from({ length: 50 }, (_, i) => `Missing${i}`)
    const methods = Array.from(
      { length: 2000 },
      (_, i) => `  @Post('r${i}')\n  m${i}(@Body() input: Missing${i % 50}) {}`,
    ).join('\n')
    files.push({
      path: 'src/c.controller.ts',
      text: `${NEST}import { Body } from '@nestjs/common'\nimport { ${names.join(', ')} } from './b0'\n@Controller('c')\nexport class C {\n${methods}\n}\n`,
    })
    const result = bounded(
      () => extractFromRepository({ files, skipped: emptySkipCounts(), bytes: 0 }),
      { ms: 20_000, mb: 500 },
    )
    expect(result.ok && result.stats.found.routes).toBe(2000)
    expect(result.ok && result.stats.found.validates).toBe(0)
  }, 30_000)
})

describe('a hostile schema.prisma', () => {
  it('reads 10 MB of models in bounded time', () => {
    const model = (i: number) => `model M${i} {\n  id Int @id\n  name String? @map("n")\n}\n`
    const parts: string[] = []
    let size = 0
    for (let i = 0; size < 10 * MB; i += 1) {
      const part = model(i)
      parts.push(part)
      size += part.length
    }
    const schema = bounded(() => readPrismaSchema(parts.join('')), { ms: 5000, mb: 600 })
    expect(schema !== 'time' && schema.models.length).toBe(parts.length)
  }, 30_000)

  it('skips a line of 10 MB, and lines built to make a pattern rescan, in bounded time', () => {
    const long = `model A {\n  id Int @id ${'@'.repeat(10 * MB)}\n}\n`
    const one = bounded(() => readPrismaSchema(long), { ms: 2000, mb: 100 })
    expect(one !== 'time' && one.models[0]?.fields).toEqual([])
    // Each line just under the cap, of what the field and attribute patterns try to read.
    const rescan = `${'a '.repeat(990)}`
    const relation = `x Y @relation(${'fields'.repeat(300)}`
    const lines = Array.from({ length: 5000 }, (_, i) => (i % 2 ? rescan : relation))
    const text = `model B {\n${lines.join('\n')}\n}\n`
    const many = bounded(() => readPrismaSchema(text), { ms: 3000, mb: 200 })
    expect(many !== 'time' && many.models).toHaveLength(1)
  })

  it('stops at the deadline and keeps nothing of the file', () => {
    const text = 'model A {\n  id Int @id\n}\n'.repeat(5000)
    expect(readPrismaSchema(text, EXTRACT_LIMITS, 0)).toBe('time')
    const read = readFileFacts('prisma/schema.prisma', text, EXTRACT_LIMITS, 0)
    expect(read.failure).toBe('time')
    expect(read.file.facts).toBeUndefined()
  })
})

/** An in-memory repository of one NestJS package, extracted. */
function extractNest(files: Record<string, string>, limits: ExtractLimits = EXTRACT_LIMITS) {
  const result = extractFromRepository(
    {
      files: [
        { path: 'package.json', text: NEST_MANIFEST },
        ...Object.entries(files).map(([path, text]) => ({ path, text })),
      ],
      skipped: emptySkipCounts(),
      bytes: 0,
    },
    { limits },
  )
  if (!result.ok) throw new Error(result.problems.join('\n'))
  return result
}

describe('review round: inputs written to defeat a bound', () => {
  it('reads one guard named 250 000 times on a class of 32 000 methods in bounded time', () => {
    const guards = Array.from({ length: 250_000 }, () => 'A').join(', ')
    const methods = Array.from({ length: 32_000 }, (_, i) => `  @Get() m${i}() {}`).join('\n')
    const text = `${NEST}import { A } from './a.guard'\n@Controller('c')\n@UseGuards(${guards})\nexport class C {\n${methods}\n}\n`
    const { file } = bounded(() => readFileFacts('src/c.controller.ts', text), {
      ms: 30_000,
      mb: 900,
    })
    const routes = file.facts?.routes ?? []
    expect(routes).toHaveLength(EXTRACT_LIMITS.routesPerFile)
    expect(routes[0]?.guards).toEqual([{ specifier: './a.guard', imported: 'A' }])
    // The same guard as a global one, a quarter of a million times.
    const app = `import { APP_GUARD } from '@nestjs/core'\nimport { A } from './a.guard'\napp.useGlobalGuards(${Array.from({ length: 250_000 }, () => 'new A()').join(', ')})\n`
    const global = bounded(() => readFileFacts('src/main.ts', app), { ms: 30_000, mb: 900 })
    expect(global.file.facts?.nest?.globalGuards).toHaveLength(1)
  }, 120_000)

  it('links 60 schema files of list fields against one model of 90 000 fields in bounded time', () => {
    const PRISMA = JSON.stringify({ name: 'db', dependencies: { '@prisma/client': '6.16.2' } })
    const big = Array.from({ length: 90_000 }, (_, i) => `  f${i} Int`).join('\n')
    const files = [
      { path: 'package.json', text: PRISMA },
      { path: 'prisma/schema/b.prisma', text: `model B {\n  id Int @id\n${big}\n}\n` },
    ]
    for (let file = 0; file < 60; file += 1) {
      const lists = Array.from({ length: 20_000 }, (_, i) => `  a${i} B[]`).join('\n')
      files.push({ path: `prisma/schema/a${file}.prisma`, text: `model A${file} {\n${lists}\n}\n` })
    }
    const result = bounded(
      () => extractFromRepository({ files, skipped: emptySkipCounts(), bytes: 0 }),
      { ms: 30_000, mb: 1500 },
    )
    // B lists none of the A models back: no implicit many-to-many, and A holds no key.
    expect(result.ok && result.stats.found.tables).toBe(61)
    expect(result.ok && result.map.edges.filter((edge) => edge.kind === 'references')).toEqual([])
  }, 120_000)

  it('drops a global prefix no route path could hold, before it is joined to any route', () => {
    const methods = Array.from({ length: 5000 }, (_, i) => `  @Get('r${i}') m${i}() {}`).join('\n')
    const result = bounded(
      () =>
        extractNest({
          'src/main.ts': `app.setGlobalPrefix('${'/'.repeat(MB)}')\n`,
          'src/c.controller.ts': `${NEST}@Controller('c')\nexport class C {\n${methods}\n}\n`,
        }),
      { ms: 8000, mb: 500 },
    )
    const routes = result.map.nodes.filter((node) => node.kind === 'route')
    expect(routes).toHaveLength(5000)
    expect(routes.every((node) => node.route?.path.startsWith('/c/r'))).toBe(true)
  }, 30_000)

  it('reads a field line of spaces ending in a carriage return in linear time', () => {
    const line = `a b${' '.repeat(1990)}c\rd`
    const text = `model A {\n${Array.from({ length: 5000 }, () => line).join('\n')}\n}\n`
    const schema = bounded(() => readPrismaSchema(text), { ms: 2000, mb: 200 })
    expect(schema !== 'time' && schema.models[0]?.fields).toHaveLength(5000)
  }, 30_000)

  it('looks up names among the declarations of a file in time linear in their number', () => {
    const time = (count: number) => {
      // `@IsEnum` of a name the file does not declare, among as many enums: each one used to
      // scan every declaration of the file. And routes taking a class that is no validator,
      // among as many that are: each one used to scan the file's validators.
      const enums = Array.from({ length: count }, (_, i) => `enum E${i} { A }`).join('\n')
      const properties = Array.from({ length: count }, (_, i) => `  @IsEnum(Missing) p${i}: string`)
      const dtos = Array.from(
        { length: count },
        (_, i) => `export class D${i} { @IsString() v: string }`,
      ).join('\n')
      const methods = Array.from(
        { length: count },
        (_, i) => `  @Post('r${i}') m${i}(@Body() input: Plain) {}`,
      ).join('\n')
      const text = `${NEST}import { Body } from '@nestjs/common'\nimport { IsEnum, IsString } from 'class-validator'\n${enums}\nexport class Plain {}\nexport class Big {\n${properties.join('\n')}\n}\n${dtos}\n@Controller('c')\nexport class C {\n${methods}\n}\n`
      const limits = { ...EXTRACT_LIMITS, routesPerFile: count }
      const started = performance.now()
      const result = extractNest({ 'src/c.controller.ts': text }, limits)
      expect(result.stats.found.routes).toBe(count)
      expect(result.stats.found.validates).toBe(0)
      return performance.now() - started
    }
    time(2000)
    // Four times the declarations: about four times the time when linear, sixteen when each
    // lookup scans them all.
    const ratio = time(30_000) / time(7500)
    expect(ratio).toBeLessThan(8)
  }, 120_000)

  it('hashes methods whose names a map cuts to one in time linear in their number', () => {
    const time = (count: number) => {
      const name = `C${'x'.repeat(199)}`
      const methods = Array.from({ length: count }, (_, i) => `  @Get('r${i}') m${i}() {}`)
      const text = `${NEST}@Controller('c')\nexport class ${name} {\n${methods.join('\n')}\n}\n`
      const limits = { ...EXTRACT_LIMITS, routesPerFile: count }
      const started = performance.now()
      const result = extractNest({ 'src/c.controller.ts': text }, limits)
      expect(result.stats.found.routes).toBe(count)
      return performance.now() - started
    }
    time(2000)
    // Six times the methods: about six times the time when linear, 36 when quadratic (it was 21
    // before the index: every node searched every declaration of the same cut name).
    const ratio = time(60_000) / time(10_000)
    expect(ratio).toBeLessThan(12)
  }, 120_000)
})
