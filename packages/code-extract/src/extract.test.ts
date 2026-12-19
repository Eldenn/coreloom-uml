import {
  appKey,
  columnKey,
  domainKey,
  parseCodeMap,
  routeKey,
  tableKey,
} from '@coreloom-uml/codemap'
import { describe, expect, it } from 'vitest'
import { extractCodeMap } from './extract.ts'
import { ADONIS_FIXTURE, adonisGraph, listedRoutes } from './test-fixtures.ts'

const API = 'apps/api'
const PROJECTS_CONTROLLER = `${API}/app/projects/controllers/projects-controller.ts`
const PROJECT_MODEL = `${API}/app/projects/models/project.ts#Project`

async function fixtureMap() {
  const result = await extractCodeMap(ADONIS_FIXTURE, { graph: adonisGraph() })
  if (!result.ok) throw new Error(result.problems.join('\n'))
  return result
}

function edgesOf(map: Awaited<ReturnType<typeof fixtureMap>>['map'], kind: string) {
  return map.edges.filter((edge) => edge.kind === kind).map((edge) => `${edge.from} -> ${edge.to}`)
}

describe('extractCodeMap on a copy of apps/api', () => {
  it('adds the readers facts to graphify map, as a map parseCodeMap accepts', async () => {
    const { map, added, stats } = await fixtureMap()
    expect(parseCodeMap(map).ok).toBe(true)
    expect(added).toBe(true)
    expect(map.header.extractor).toEqual({ name: 'graphify+code-extract', version: '0.9.108+3' })
    expect(stats.unparsed).toEqual({ syntax: 0, depth: 0 })
    expect(stats.droppedEdges).toBe(0)
    // graphify's own nodes keep their keys.
    expect(
      map.nodes.find((node) => node.key === `${PROJECTS_CONTROLLER}#ProjectsController.index`)
        ?.kind,
    ).toBe('method')
  })

  it('holds a route node for every verb and path ace list:routes lists', async () => {
    const { map } = await fixtureMap()
    const routes = map.nodes
      .filter((node) => node.kind === 'route')
      .map((node) => node.key)
      .sort()
    const listed = listedRoutes()
      .flatMap((route) =>
        route.methods.map((method) => routeKey(method as 'GET', route.pattern, API)),
      )
      .sort()
    expect(routes).toEqual(listed)
  })

  it('links each route to the controller method that serves it', async () => {
    const { map } = await fixtureMap()
    const serves = edgesOf(map, 'serves')
    expect(serves).toContain(
      `${PROJECTS_CONTROLLER}#ProjectsController.index -> ${routeKey('GET', '/projects', API)}`,
    )
    expect(serves).toContain(
      `${PROJECTS_CONTROLLER}#ProjectsController.destroy -> ${routeKey('DELETE', '/projects/:id', API)}`,
    )
    expect(serves).toContain(
      `${API}/app/architectures/controllers/duplicate-architecture-controller.ts#DuplicateArchitectureController.handle -> ${routeKey('POST', '/architectures/:id/duplicate', API)}`,
    )
    // Every route of the projects controller (the fixture holds that controller).
    const projectRoutes = listedRoutes().filter(
      (route) => route.handler.moduleNameOrPath === '#app/projects/controllers/projects-controller',
    )
    for (const route of projectRoutes) {
      expect(serves).toContain(
        `${PROJECTS_CONTROLLER}#ProjectsController.${route.handler.method} -> ${routeKey(route.methods[0] as 'GET', route.pattern, API)}`,
      )
    }
  })

  it('reads the tables and columns the migrations leave, in their order', async () => {
    const { map } = await fixtureMap()
    const columns = (table: string) =>
      map.nodes
        .filter((node) => node.kind === 'column' && node.key.startsWith(`${tableKey(table, API)}.`))
        .map((node) => node.name)
        .sort()
    expect(
      map.nodes
        .filter((node) => node.kind === 'table')
        .map((node) => node.name)
        .sort(),
    ).toEqual(['architectures', 'projects', 'users'])
    // Created, then two columns added by `alterTable`.
    expect(columns('users')).toEqual([
      'avatar_key',
      'created_at',
      'email',
      'email_verified_at',
      'full_name',
      'id',
      'password',
      'updated_at',
    ])
    expect(columns('projects')).toEqual([
      'created_at',
      'description',
      'id',
      'name',
      'updated_at',
      'user_id',
    ])
    const column = (table: string, name: string) =>
      map.nodes.find((node) => node.key === columnKey(table, name, API))?.column
    expect(column('users', 'email')).toEqual({ type: 'string(254)', nullable: false })
    // Added nullable, made not nullable, made nullable again by a later migration.
    expect(column('architectures', 'project_id')).toEqual({ type: 'integer', nullable: true })
    const table = map.nodes.find((node) => node.key === tableKey('users', API))
    expect(table?.path).toBe(`${API}/database/migrations/1714000000000_create-users-table.ts`)
    expect(edgesOf(map, 'contains')).toContain(
      `${tableKey('users', API)} -> ${columnKey('users', 'email', API)}`,
    )
  })

  it('links each Lucid model to its table and to the models it relates to', async () => {
    const { map } = await fixtureMap()
    const references = edgesOf(map, 'references')
    expect(references).toContain(`${PROJECT_MODEL} -> ${tableKey('projects', API)}`)
    expect(references).toContain(
      `${API}/app/users/models/user.ts#User -> ${tableKey('users', API)}`,
    )
    // `@belongsTo(() => User)`, `@hasMany(() => Architecture)`; the other related models are not
    // in the fixture.
    expect(references).toContain(`${PROJECT_MODEL} -> ${API}/app/users/models/user.ts#User`)
    expect(references).toContain(
      `${PROJECT_MODEL} -> ${API}/app/architectures/models/architecture.ts#Architecture`,
    )
  })

  it('marks validators, guards and jobs, and links what uses them', async () => {
    const { map } = await fixtureMap()
    const input = `${API}/app/projects/validators/projects-input.ts#createProjectInput`
    expect(map.nodes.find((node) => node.key === input)?.kind).toBe('validator')
    expect(edgesOf(map, 'validates')).toContain(
      `${input} -> ${PROJECTS_CONTROLLER}#ProjectsController.store`,
    )
    const auth = `${API}/app/auth/middleware/auth-middleware.ts#AuthMiddleware`
    expect(map.nodes.find((node) => node.key === auth)?.kind).toBe('guard')
    expect(edgesOf(map, 'guards')).toContain(`${auth} -> ${routeKey('GET', '/projects', API)}`)
    expect(edgesOf(map, 'guards')).not.toContain(`${auth} -> ${routeKey('GET', '/health', API)}`)
    const job = `${API}/app/jobs/refresh-skills_job.ts#RefreshSkillsJob`
    expect(map.nodes.find((node) => node.key === job)?.entry).toBe('job')
    expect(edgesOf(map, 'dispatches')).toContain(
      `${API}/app/skills/controllers/admin-skills-controller.ts#AdminSkillsController.refresh -> ${job}`,
    )
  })

  it('puts files in their domain and domains in their application', async () => {
    const { map } = await fixtureMap()
    const contains = edgesOf(map, 'contains')
    const projects = domainKey(`${API}/app/projects`)
    expect(map.nodes.find((node) => node.key === appKey(API))?.name).toBe('@coreloom-uml/api')
    expect(contains).toContain(`${appKey(API)} -> ${projects}`)
    expect(contains).toContain(`${projects} -> ${PROJECTS_CONTROLLER}`)
    expect(contains).toContain(`${appKey(API)} -> ${API}/start/routes.ts`)
  })

  it('hashes what is long enough to hash, and nothing shorter (O18)', async () => {
    const { map } = await fixtureMap()
    const node = (key: string) => map.nodes.find((item) => item.key === key)
    expect(node(PROJECTS_CONTROLLER)?.contentHash).toMatch(/^[0-9a-f]{64}$/)
    expect(node(`${PROJECTS_CONTROLLER}#ProjectsController.index`)?.contentHash).toMatch(
      /^[0-9a-f]{64}$/,
    )
    expect(node(tableKey('users', API))?.contentHash).toMatch(/^[0-9a-f]{64}$/)
    // `table.string('avatar_key').nullable()` is 38 bytes.
    expect(node(columnKey('users', 'avatar_key', API))?.contentHash).toBeUndefined()
    // Two runs give the same hashes.
    const again = await fixtureMap()
    expect(again.map.nodes.map((item) => item.contentHash)).toEqual(
      map.nodes.map((item) => item.contentHash),
    )
  })
})
