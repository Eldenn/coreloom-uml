import { join } from 'node:path'
import { type CodeMap, parseCodeMap, routeKey, tableKey } from '@coreloom-uml/codemap'
import { describe, expect, it } from 'vitest'
import { extractCodeMap } from './extract.ts'
import { frameworksOf } from './frameworks.ts'
import { readPrismaSchema } from './prisma/schema.ts'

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
    ]).toEqual(['nestjs', 'typeorm'])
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
    expect(keysOf(map, 'app')).toEqual(['app:apps/admin', 'app:apps/shop', 'app:packages/shared'])
  })
})
