import { join } from 'node:path'
import { type CodeMap, parseCodeMap, routeKey, tableKey } from '@coreloom-uml/codemap'
import { describe, expect, it } from 'vitest'
import { extractCodeMap, extractFromRepository } from './extract.ts'
import { frameworksOf } from './frameworks.ts'
import { readPrismaSchema } from './prisma/schema.ts'
import { emptySkipCounts } from './repository.ts'

/**
 * Which reader runs where: a Prisma schema, a repository of a framework no reader knows
 * (Express), and a monorepo holding an AdonisJS app, a NestJS app and a library of neither,
 * each holding a decoy of the other framework's code that its own reader must not read.
 */

const FIXTURES = join(import.meta.dirname, '..', 'fixtures')

async function mapOf(folder: string) {
  const result = await extractCodeMap(join(FIXTURES, folder))
  if (!result.ok) throw new Error(result.problems.join('\n'))
  expect(parseCodeMap(result.map).ok).toBe(true)
  return result
}

function keysOf(map: CodeMap, kind: string): string[] {
  return map.nodes
    .filter((node) => node.kind === kind)
    .map((node) => node.key)
    .sort()
}

function edgesOf(map: CodeMap, kind: string): string[] {
  return map.edges
    .filter((edge) => edge.kind === kind)
    .map((edge) => `${edge.from} -> ${edge.to}`)
    .sort()
}

describe('frameworks', () => {
  it('are read from the dependencies a manifest declares', () => {
    expect([
      ...frameworksOf({ dependencies: { '@nestjs/core': '11.0.0', typeorm: '0.3.0' } }),
    ]).toEqual(['nestjs'])
    expect([...frameworksOf({ devDependencies: { prisma: '6.0.0' } })]).toEqual(['prisma'])
    expect([...frameworksOf({ dependencies: { express: '5.0.0' } })]).toEqual([])
    expect([...frameworksOf(null)]).toEqual([])
  })
})

describe('the Prisma reader', () => {
  it('reads the models as tables, their fields as columns and their relations', async () => {
    const { map, stats } = await mapOf('prisma')
    expect(stats.found.tables).toBe(4)
    expect(keysOf(map, 'table')).toEqual(
      [tableKey('users'), tableKey('Profile'), tableKey('Order'), tableKey('Product')].sort(),
    )
    const columns = (table: string) =>
      map.nodes
        .filter((node) => node.kind === 'column' && node.key.startsWith(`${tableKey(table)}.`))
        .map((node) => [node.name, node.column?.type, node.column?.nullable])
    expect(columns('users')).toEqual([
      ['created_at', 'DateTime', false],
      ['email', 'VarChar(254)', false],
      ['id', 'Int', false],
      ['name', 'String', true],
      ['role', 'enum(2)', false],
    ])
    expect(columns('Order')).toEqual([
      ['id', 'Uuid', false],
      ['location', 'Unsupported', true],
      ['note', 'String', false],
      ['total', 'Decimal(10, 2)', false],
      ['userId', 'Int', false],
    ])
    expect(columns('Product')).toEqual([
      ['id', 'Int', false],
      ['tags', 'String[]', false],
      ['title', 'String', false],
    ])
    // The side holding the key, and both sides of the implicit many-to-many.
    expect(edgesOf(map, 'references')).toEqual(
      [
        `${tableKey('Order')} -> ${tableKey('Product')}`,
        `${tableKey('Order')} -> ${tableKey('users')}`,
        `${tableKey('Product')} -> ${tableKey('Order')}`,
        `${tableKey('Profile')} -> ${tableKey('users')}`,
      ].sort(),
    )
  })

  it('reads blocks line by line: comments, strings, maps and native types', () => {
    const schema = readPrismaSchema(
      [
        'model  Account {  ',
        '  id   String @id @map("account_id") // the key',
        '  note String @default("a // b")',
        '  @@map(name: "accounts")',
        '}',
        'enum Tier { // the plans',
        '  FREE',
        '  PRO',
        '}',
      ].join('\r\n'),
    )
    if (schema === 'time') throw new Error('time')
    expect(schema.models).toMatchObject([
      {
        name: 'Account',
        table: 'accounts',
        fields: [
          { name: 'id', column: 'account_id', type: 'String' },
          { name: 'note', column: 'note', type: 'String' },
        ],
      },
    ])
    expect(schema.enums).toEqual([{ name: 'Tier', values: 2 }])
  })
})

describe('a repository whose framework no reader knows', () => {
  it('gets the generic level only, without an error', async () => {
    const { map, stats } = await mapOf('express')
    expect(stats.unparsed).toEqual({ syntax: 0, depth: 0 })
    const kinds = new Set(map.nodes.map((node) => node.kind))
    for (const kind of ['route', 'table', 'column', 'validator', 'guard', 'domain']) {
      expect(kinds.has(kind as never), kind).toBe(false)
    }
    expect(keysOf(map, 'app')).toEqual(['app:.'])
    expect(edgesOf(map, 'calls')).toEqual(['src/routes/payments.ts#stripe -> external:stripe'])
  })
})

describe('a monorepo of an AdonisJS app and a NestJS app', () => {
  it("runs each reader on its own app only, and neither on a library's code", async () => {
    const { map } = await mapOf('monorepo')
    expect(keysOf(map, 'route')).toEqual(
      [
        routeKey('GET', '/reports', 'apps/admin'),
        routeKey('GET', '/v1/carts/:id', 'apps/shop'),
        routeKey('POST', '/v1/carts', 'apps/shop'),
      ].sort(),
    )
    expect(edgesOf(map, 'serves')).toEqual(
      [
        `apps/admin/app/reports/controllers/reports-controller.ts#ReportsController.index -> ${routeKey('GET', '/reports', 'apps/admin')}`,
        `apps/shop/src/carts/carts.controller.ts#CartsController.create -> ${routeKey('POST', '/v1/carts', 'apps/shop')}`,
        `apps/shop/src/carts/carts.controller.ts#CartsController.show -> ${routeKey('GET', '/v1/carts/:id', 'apps/shop')}`,
      ].sort(),
    )
    expect(keysOf(map, 'domain')).toEqual([
      'domain:apps/admin/app/reports',
      'domain:apps/shop/src/carts',
    ])
    expect(keysOf(map, 'app')).toEqual([
      'app:apps/admin',
      'app:apps/shop',
      'app:packages/dto',
      'app:packages/shared',
    ])
  })

  it('reads the DTOs of a library that declares class-validator only', async () => {
    const { map } = await mapOf('monorepo')
    const dto = 'packages/dto/src/create-cart.dto.ts#CreateCartDto'
    expect(keysOf(map, 'validator')).toEqual([dto])
    // Imported through the app's tsconfig path and the library's barrel.
    expect(edgesOf(map, 'validates')).toEqual([
      `${dto} -> apps/shop/src/carts/carts.controller.ts#CartsController.create`,
    ])
  })
})

/** An in-memory repository, extracted. */
function extracted(files: Record<string, string>) {
  const result = extractFromRepository({
    files: Object.entries(files).map(([path, text]) => ({ path, text })),
    skipped: emptySkipCounts(),
    bytes: 0,
  })
  if (!result.ok) throw new Error(result.problems.join('\n'))
  return result.map
}

describe('frameworks declared above a package', () => {
  it('reach an app whose dependencies are hoisted to the root manifest', () => {
    const map = extracted({
      'package.json': JSON.stringify({
        name: 'root',
        workspaces: ['apps/*'],
        dependencies: { '@adonisjs/core': '7.0.0', '@vinejs/vine': '4.0.0' },
      }),
      'apps/api/package.json': JSON.stringify({ name: 'api', imports: { '#app/*': './app/*.js' } }),
      'apps/api/start/routes.ts': `import router from '@adonisjs/core/services/router'
const Ping = () => import('#app/ping/ping-controller')
router.get('/ping', [Ping, 'show'])`,
      'apps/api/app/ping/ping-controller.ts': 'export default class PingController { show() {} }',
      // A nested manifest declaring nothing (a fixture folder) does not hide the app's reader.
      'apps/api/app/ping/samples/package.json': '{"name":"samples"}',
      'apps/api/app/ping/samples/routes.ts': `import router from '@adonisjs/core/services/router'
router.get('/sample', () => 'ok')`,
    })
    expect(keysOf(map, 'route')).toEqual([
      routeKey('GET', '/ping', 'apps/api'),
      routeKey('GET', '/sample', 'apps/api/app/ping/samples'),
    ])
  })
})

describe('a Nest CLI monorepo: two applications in one package', () => {
  it("never applies one application's global prefix or APP_GUARD to the other's routes", () => {
    const nest = `import { Controller, Get, Module } from '@nestjs/common'\n`
    const map = extracted({
      'package.json': JSON.stringify({ name: 'mono', dependencies: { '@nestjs/core': '11.1.6' } }),
      'apps/admin/src/main.ts': `const app = await NestFactory.create(AppModule)
app.setGlobalPrefix('admin')`,
      'apps/admin/src/app.module.ts': `${nest}import { APP_GUARD } from '@nestjs/core'
import { AdminGuard } from './admin.guard'
@Module({ providers: [{ provide: APP_GUARD, useClass: AdminGuard }] })
export class AppModule {}`,
      'apps/admin/src/admin.guard.ts': 'export class AdminGuard { canActivate() { return true } }',
      'apps/admin/src/stats.controller.ts': `${nest}@Controller('stats')
export class StatsController { @Get() list() {} }`,
      'apps/shop/src/health.controller.ts': `${nest}@Controller('health')
export class HealthController { @Get() check() {} }`,
    })
    expect(keysOf(map, 'route')).toEqual([
      routeKey('GET', '/admin/stats'),
      routeKey('GET', '/health'),
    ])
    expect(edgesOf(map, 'guards')).toEqual([
      `apps/admin/src/admin.guard.ts#AdminGuard -> ${routeKey('GET', '/admin/stats')}`,
    ])
  })
})
