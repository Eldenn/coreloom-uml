import { join } from 'node:path'
import {
  buildArchitectureGraph,
  type CodeMap,
  detectEntryPoints,
  findUncoveredFlows,
  matchDiagram,
  parseCodeMap,
  tableKey,
} from '@coreloom-uml/codemap'
import { describe, expect, it } from 'vitest'
import { extractCodeMap, extractFromRepository } from './extract.ts'
import { EXTRACT_LIMITS } from './limits.ts'
import { emptySkipCounts } from './repository.ts'
import { ADONIS_FIXTURE, adonisGraph } from './test-fixtures.ts'

/**
 * `reads` and `writes`: a function or method that reads or writes a table through Lucid,
 * TypeORM or Prisma, the table named by the model class, the entity, the Prisma model or a
 * literal. Nothing is guessed: a receiver or a model that cannot be resolved gives no edge.
 */

const FIXTURES = join(import.meta.dirname, '..', 'fixtures')
const API = 'apps/api'
const PROJECTS = tableKey('projects', API)
const ARCHITECTURES = tableKey('architectures', API)

function accesses(map: CodeMap): string[] {
  return map.edges
    .filter((edge) => edge.kind === 'reads' || edge.kind === 'writes')
    .map((edge) => `${edge.from} ${edge.kind} ${edge.to} (${edge.confidence})`)
    .sort()
}

async function mapOf(root: string, graph?: unknown) {
  const result = await extractCodeMap(root, graph === undefined ? {} : { graph })
  if (!result.ok) throw new Error(result.problems.join('\n'))
  expect(parseCodeMap(result.map).ok).toBe(true)
  return result
}

const ADONIS_MANIFEST = JSON.stringify({
  name: 'api',
  imports: { '#app/*': './app/*.js', '#models/*': './app/models/*.js' },
  dependencies: { '@adonisjs/core': '6.0.0', '@adonisjs/lucid': '21.0.0' },
})
const MIGRATION = `import { BaseSchema } from '@adonisjs/lucid/schema'
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('projects', (table) => { table.increments('id') })
    this.schema.createTable('audit_logs', (table) => { table.increments('id') })
  }
}
`
const PROJECT_MODEL = `import { BaseModel, column } from '@adonisjs/lucid/orm'
export default class Project extends BaseModel {
  @column({ isPrimary: true })
  declare id: number
}
`

/** An AdonisJS app in memory: its manifest, a migration, the `Project` model and `files`. */
function adonis(files: Record<string, string>) {
  return extractFromRepository({
    files: [
      { path: 'package.json', text: ADONIS_MANIFEST },
      { path: 'database/migrations/1_create.ts', text: MIGRATION },
      { path: 'app/models/project.ts', text: PROJECT_MODEL },
      ...Object.entries(files).map(([path, text]) => ({ path, text })),
    ],
    skipped: emptySkipCounts(),
    bytes: 0,
  })
}

function adonisAccesses(files: Record<string, string>): string[] {
  const result = adonis(files)
  if (!result.ok) throw new Error(result.problems.join('\n'))
  return accesses(result.map)
}

describe('reads and writes on the AdonisJS fixture (Lucid)', () => {
  it('reads projects from a controller that queries Project, writes it where it is created', async () => {
    const { map, stats } = await mapOf(ADONIS_FIXTURE, adonisGraph())
    const edges = accesses(map)
    const controller = `${API}/app/projects/controllers/projects-controller.ts#ProjectsController`
    const writes = `${API}/app/projects/services/project-writes.ts`
    expect(edges).toContain(`${controller}.index reads ${PROJECTS} (extracted)`)
    expect(edges).toContain(
      `${API}/app/projects/services/owned-project.ts#findOwnedProject reads ${PROJECTS} (extracted)`,
    )
    expect(edges).toContain(`${writes}#createProject writes ${PROJECTS} (extracted)`)
    // `project.save()` and `project.delete()` on a parameter typed `Project`.
    expect(edges).toContain(`${writes}#updateProject writes ${PROJECTS} (extracted)`)
    expect(edges).toContain(`${writes}#deleteProject writes ${PROJECTS} (extracted)`)
    expect(edges).toContain(
      `${API}/app/architectures/services/architecture-writes.ts#createArchitecture writes ${ARCHITECTURES} (extracted)`,
    )
    // `CodeMap.query()`: a model the fixture does not hold, so no table and no edge.
    expect(edges.filter((edge) => edge.includes('code_maps'))).toEqual([])
    expect(stats.found.reads).toBe(edges.filter((edge) => edge.includes(' reads ')).length)
    expect(stats.found.writes).toBe(edges.filter((edge) => edge.includes(' writes ')).length)
  })

  it('reads a literal table through db.from, writes it by the call chained after', () => {
    const edges = adonisAccesses({
      'app/services/audit.ts': `import db from '@adonisjs/lucid/services/db'
export function recent() {
  return db.from('audit_logs').orderBy('id', 'desc').limit(10)
}
export async function purge() {
  await db.from('audit_logs').where('id', '<', 10).delete()
}
export async function record() {
  await db.table('audit_logs').insert({ id: 1 })
}
export async function inTransaction() {
  await db.transaction(async (trx) => {
    await trx.from('audit_logs').where('id', 1).update({ id: 2 })
  })
}
export async function computed(name: string) {
  await db.from(name).delete()
  await db.from('not_a_table').delete()
}
`,
    })
    const audit = 'app/services/audit.ts'
    const logs = tableKey('audit_logs')
    expect(edges).toEqual([
      `${audit}#inTransaction writes ${logs} (inferred)`,
      `${audit}#purge writes ${logs} (extracted)`,
      `${audit}#recent reads ${logs} (extracted)`,
      `${audit}#record writes ${logs} (extracted)`,
    ])
  })

  it('writes from an instance a model call returned, as inferred, and from top-level code', () => {
    const edges = adonisAccesses({
      'app/services/rename.ts': `import Project from '#models/project'
export async function rename(id: number, name: string) {
  const project = await Project.findOrFail(id)
  await project.merge({ name }).save()
}
export async function fresh() {
  const project = new Project()
  await project.save()
}
export async function many() {
  return Project.query().where('id', 1).update({ name: 'x' })
}
`,
      'database/seeders/main.ts': `import Project from '#app/models/project'
await Project.createMany([{ name: 'a' }])
`,
    })
    const rename = 'app/services/rename.ts'
    expect(edges).toEqual([
      `${rename}#fresh writes ${tableKey('projects')} (extracted)`,
      `${rename}#many writes ${tableKey('projects')} (extracted)`,
      `${rename}#rename reads ${tableKey('projects')} (extracted)`,
      `${rename}#rename writes ${tableKey('projects')} (inferred)`,
      `database/seeders/main.ts writes ${tableKey('projects')} (extracted)`,
    ])
  })

  it('gives no edge for a receiver it cannot resolve, nor for a model out of the repository', () => {
    const edges = adonisAccesses({
      'app/services/decoys.ts': `import Project from '#models/project'
import User from '@acme/models/user'
import vine from '@vinejs/vine'
const models: Record<string, typeof Project> = { Project }
export async function decoys(name: string, row: { save(): Promise<void> }, other: any) {
  await models[name].query()
  await models['Project'].create({})
  await (globalThis as any)[\`\${name}Model\`].create({})
  await User.create({})
  await row.save()
  await other.delete()
  vine.create({})
  await Project.boot()
}
`,
    })
    expect(edges).toEqual([])
  })

  it('reads nothing as Lucid in a package that does not declare AdonisJS', () => {
    const result = extractFromRepository({
      files: [
        { path: 'package.json', text: JSON.stringify({ name: 'lib' }) },
        { path: 'database/migrations/1_create.ts', text: MIGRATION },
        { path: 'app/models/project.ts', text: PROJECT_MODEL },
        {
          path: 'app/x.ts',
          text: `import Project from './models/project.ts'\nexport const all = () => Project.all()\n`,
        },
      ],
      skipped: emptySkipCounts(),
      bytes: 0,
    })
    if (!result.ok) throw new Error(result.problems.join('\n'))
    expect(accesses(result.map)).toEqual([])
  })
})

describe('reads and writes on the NestJS fixture (TypeORM)', () => {
  it('follows an injected repository and getRepository to the entity table', async () => {
    const { map } = await mapOf(join(FIXTURES, 'nest'))
    const users = 'src/users/users.service.ts#UsersService'
    const articles = 'src/articles/articles.service.ts#ArticlesService'
    const stats = 'src/articles/articles.stats.ts#ArticlesStats'
    expect(accesses(map)).toEqual(
      [
        `${users}.findAll reads ${tableKey('users')} (extracted)`,
        `${users}.findOne reads ${tableKey('users')} (extracted)`,
        // `this.users.create(input)` builds an entity; the `save` around it writes.
        `${users}.create writes ${tableKey('users')} (extracted)`,
        `${users}.update writes ${tableKey('users')} (extracted)`,
        `${users}.remove writes ${tableKey('users')} (extracted)`,
        `${articles}.list reads ${tableKey('article')} (extracted)`,
        `${articles}.create writes ${tableKey('article')} (extracted)`,
        `${stats}.published reads ${tableKey('article')} (extracted)`,
        `${stats}.purgeDrafts writes ${tableKey('article')} (inferred)`,
      ].sort(),
    )
  })
})

describe('reads and writes on the Prisma fixture', () => {
  it('reads and writes the table of the model a client call names', async () => {
    const { map } = await mapOf(join(FIXTURES, 'prisma'))
    const users = 'src/users.ts'
    expect(accesses(map)).toEqual(
      [
        `src/orders.ts#ordersOf reads ${tableKey('Order')} (extracted)`,
        `${users}#signUp writes ${tableKey('users')} (extracted)`,
        `${users}#userCount reads ${tableKey('users')} (extracted)`,
        // Through the transaction's client: its type is not written.
        `${users}#placeOrder reads ${tableKey('users')} (inferred)`,
        `${users}#placeOrder writes ${tableKey('Order')} (inferred)`,
      ].sort(),
    )
  })
})

function repository(files: Record<string, string>) {
  const result = extractFromRepository({
    files: Object.entries(files).map(([path, text]) => ({ path, text })),
    skipped: emptySkipCounts(),
    bytes: 0,
  })
  if (!result.ok) throw new Error(result.problems.join('\n'))
  return accesses(result.map)
}

describe('TypeORM and Prisma beyond the fixtures', () => {
  it('reads a query builder by what is chained on it, and needs the class to be an entity', () => {
    const edges = repository({
      'package.json': JSON.stringify({
        name: 'api',
        dependencies: { '@nestjs/core': '11.1.6', typeorm: '0.3.26' },
      }),
      'src/note.entity.ts': `import { Entity, PrimaryGeneratedColumn } from 'typeorm'
@Entity()
export class Note {
  @PrimaryGeneratedColumn()
  id: number
}
export class Plain {}
`,
      'src/notes.service.ts': `import { InjectRepository } from '@nestjs/typeorm'
import type { Repository } from 'typeorm'
import { Note, Plain } from './note.entity'
export class NotesService {
  @InjectRepository(Plain) private readonly plain: Repository<Plain>
  constructor(private readonly notes: Repository<Note>) {}
  archive() {
    return this.notes.createQueryBuilder('n').update().set({ id: 1 }).execute()
  }
  search() {
    return this.notes.createQueryBuilder('n').where('n.id = 1').getMany()
  }
  decoy(other: { find(): void }) {
    other.find()
    return this.plain.find()
  }
}
`,
    })
    const service = 'src/notes.service.ts#NotesService'
    expect(edges).toEqual([
      `${service}.archive writes ${tableKey('note')} (extracted)`,
      `${service}.search reads ${tableKey('note')} (extracted)`,
    ])
  })

  it("finds a Prisma model of another package's schema when only one holds it, as inferred", () => {
    const manifest = (name: string) =>
      JSON.stringify({ name, dependencies: { '@prisma/client': '6.16.2' } })
    const edges = repository({
      'package.json': JSON.stringify({ name: 'root', workspaces: ['apps/*', 'packages/*'] }),
      'packages/db/package.json': manifest('@acme/db'),
      'packages/db/prisma/schema.prisma': 'model Note {\n  id Int @id\n}\n',
      'apps/api/package.json': manifest('api'),
      'apps/api/src/notes.ts': `import { prisma } from '@acme/db'
export const add = () => prisma.note.create({ data: {} })
export const decoy = (store: any) => store.note.create({ data: {} })
`,
    })
    expect(edges).toEqual([
      `apps/api/src/notes.ts#add writes ${tableKey('Note', 'packages/db')} (inferred)`,
    ])
  })
})

describe('the edges stay in the repository and between the right kinds', () => {
  it('start at code of the repository and end at a table', async () => {
    for (const map of [
      (await mapOf(ADONIS_FIXTURE, adonisGraph())).map,
      (await mapOf(join(FIXTURES, 'nest'))).map,
      (await mapOf(join(FIXTURES, 'prisma'))).map,
    ]) {
      const byKey = new Map(map.nodes.map((node) => [node.key, node]))
      const edges = map.edges.filter((edge) => edge.kind === 'reads' || edge.kind === 'writes')
      expect(edges.length).toBeGreaterThan(0)
      for (const edge of edges) {
        const from = byKey.get(edge.from)
        expect(from?.path, edge.from).toBeDefined()
        expect(['file', 'class', 'function', 'method', 'variable']).toContain(from?.kind)
        expect(byKey.get(edge.to)?.kind, edge.to).toBe('table')
      }
    }
  })
})

describe('same input, same map', () => {
  it('builds the same map twice, and whatever order the files come in', async () => {
    const first = await mapOf(ADONIS_FIXTURE, adonisGraph())
    const second = await mapOf(ADONIS_FIXTURE, adonisGraph())
    expect(second.map).toEqual(first.map)
    const files = {
      'app/services/a.ts': `import Project from '#models/project'\nexport const a = () => Project.all()\n`,
      'app/services/b.ts': `import Project from '#models/project'\nexport const b = () => Project.create({})\n`,
    }
    const forward = adonis(files)
    const backward = extractFromRepository({
      files: [...Object.entries(files)]
        .reverse()
        .map(([path, text]) => ({ path, text }))
        .concat([
          { path: 'app/models/project.ts', text: PROJECT_MODEL },
          { path: 'database/migrations/1_create.ts', text: MIGRATION },
          { path: 'package.json', text: ADONIS_MANIFEST },
        ]),
      skipped: emptySkipCounts(),
      bytes: 0,
    })
    expect(backward).toEqual(forward)
  })
})

describe('the readers of a map ignore reads and writes', () => {
  it('give the same graph, matches, flows and entry points with or without them', async () => {
    const { map } = await mapOf(ADONIS_FIXTURE, adonisGraph())
    const kept = map.edges.filter((edge) => edge.kind !== 'reads' && edge.kind !== 'writes')
    expect(kept.length).toBeLessThan(map.edges.length)
    const without: CodeMap = {
      ...map,
      header: { ...map.header, edgeCount: kept.length },
      edges: kept,
    }
    expect(buildArchitectureGraph(map)).toEqual(buildArchitectureGraph(without))
    expect(findUncoveredFlows(map, [])).toEqual(findUncoveredFlows(without, []))
    expect(detectEntryPoints(map).nodes).toEqual(detectEntryPoints(without).nodes)
    const diagram = {
      kind: 'class' as const,
      classes: [{ id: 'ProjectsController' }, { id: 'Project' }],
      relations: [{ from: 'ProjectsController', to: 'Project', kind: 'association' as const }],
    }
    expect(matchDiagram(diagram, map)).toEqual(matchDiagram(diagram, without))
  })
})

describe('hostile inputs', () => {
  const bounded = <T>(fn: () => T, ms: number): T => {
    const started = performance.now()
    const result = fn()
    expect(performance.now() - started, 'milliseconds').toBeLessThan(ms)
    return result
  }

  it('reads a file of 100 000 query calls in bounded time, one edge per function', () => {
    const calls = Array.from(
      { length: 100_000 },
      (_, i) => `  await Project.query().where('id', ${i}).first()`,
    ).join('\n')
    const edges = bounded(
      () =>
        adonisAccesses({
          'app/services/many.ts': `import Project from '#models/project'\nexport async function many() {\n${calls}\n}\n`,
        }),
      45_000,
    )
    expect(edges).toEqual([`app/services/many.ts#many reads ${tableKey('projects')} (extracted)`])
  }, 120_000)

  it('reads 100 000 calls chained on one query in bounded time', () => {
    const chained = (count: number) =>
      adonis({
        'app/services/chain.ts': `import Project from '#models/project'\nexport function chain() {\n  return Project.query()${`.where('id', 1)`.repeat(count)}.delete()\n}\n`,
      })
    const result = bounded(() => chained(100_000), 45_000)
    if (!result.ok) throw new Error(result.problems.join('\n'))
    // The query lies deeper than the readers walk (`syntaxDepth`): not read, so no edge.
    expect(accesses(result.map)).toEqual([])
    // A chain the walk reaches whole is read to its end: the `delete` makes it a write.
    const short = chained(100)
    if (!short.ok) throw new Error(short.problems.join('\n'))
    expect(accesses(short.map)).toEqual([
      `app/services/chain.ts#chain writes ${tableKey('projects')} (extracted)`,
    ])
  }, 120_000)

  it('gives no edge for model names built at run time, in bounded time', () => {
    const calls = Array.from(
      { length: 50_000 },
      (_, i) =>
        `  await models[\`Model\${${i}}\`].create({})\n  await (await import(name)).default.query()`,
    ).join('\n')
    const edges = bounded(
      () =>
        adonisAccesses({
          'app/services/built.ts': `const models: any = {}\nexport async function built(name: string) {\n${calls}\n}\n`,
        }),
      45_000,
    )
    expect(edges).toEqual([])
  }, 120_000)

  it('finds the function of each call in time linear in the declarations of the file', () => {
    const time = (count: number) => {
      const functions = Array.from(
        { length: count },
        (_, i) =>
          `export async function f${i}(p: Project) {\n  await p.save()\n  return Project.all()\n}`,
      ).join('\n')
      const started = performance.now()
      const result = adonis({
        'app/services/wide.ts': `import Project from '#models/project'\n${functions}\n`,
      })
      if (!result.ok) throw new Error(result.problems.join('\n'))
      expect(result.stats.found.reads).toBe(count)
      expect(result.stats.found.writes).toBe(count)
      return performance.now() - started
    }
    time(1000)
    // Four times the functions: about four times the time when linear, sixteen when each call
    // scans every declaration of the file.
    const ratio = time(16_000) / time(4000)
    expect(ratio).toBeLessThan(8)
  }, 120_000)

  it('stops at the deadline and keeps none of the file', () => {
    const calls = Array.from({ length: 20_000 }, () => '  await Project.all()').join('\n')
    const result = extractFromRepository(
      {
        files: [
          { path: 'package.json', text: ADONIS_MANIFEST },
          {
            path: 'app/services/late.ts',
            text: `import Project from '#models/project'\nexport async function late() {\n${calls}\n}\n`,
          },
        ],
        skipped: emptySkipCounts(),
        bytes: 0,
      },
      { limits: EXTRACT_LIMITS },
      Date.now() - 1,
    )
    if (!result.ok) throw new Error(result.problems.join('\n'))
    expect(accesses(result.map)).toEqual([])
    expect(result.stats.skipped.overLimit).toBeGreaterThan(0)
  })
})
