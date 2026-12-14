import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type CodeMap, parseCodeMap, routeKey, tableKey } from '@coreloom-uml/codemap'
import { describe, expect, it } from 'vitest'
import { extractCodeMap } from './extract.ts'
import { joinNestPath } from './nest/routes.ts'
import { typeormTableName } from './typeorm/entities.ts'

/** A NestJS app written for these tests (`fixtures/nest/`): TypeORM, class-validator, bull. */
const NEST_FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'nest')

const USERS = 'src/users/users.controller.ts#UsersController'
const ARTICLES = 'src/articles/articles.controller.ts#ArticlesController'
const HEALTH = 'src/health/health.controller.ts#HealthController'
const JWT = 'src/auth/jwt-auth.guard.ts#JwtAuthGuard'
const ROLES = 'src/auth/roles.guard.ts#RolesGuard'
const THROTTLE = 'src/common/throttle.guard.ts#ThrottleGuard'

async function nestMap() {
  const result = await extractCodeMap(NEST_FIXTURE)
  if (!result.ok) throw new Error(result.problems.join('\n'))
  return result
}

function edgesOf(map: CodeMap, kind: string): string[] {
  return map.edges
    .filter((edge) => edge.kind === kind)
    .map((edge) => `${edge.from} -> ${edge.to}`)
    .sort()
}

const route = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string) => routeKey(method, path)

describe('the NestJS reader on a NestJS app', () => {
  it('builds a map parseCodeMap accepts, every file parsed', async () => {
    const { map, added, stats } = await nestMap()
    expect(parseCodeMap(map).ok).toBe(true)
    expect(added).toBe(true)
    expect(stats.unparsed).toEqual({ syntax: 0, depth: 0 })
    expect(stats.droppedRoutes).toBe(0)
    expect(stats.droppedEdges).toBe(0)
  })

  it('finds every route with its verb and full path, the global prefix first', async () => {
    const { map } = await nestMap()
    const routes = map.nodes.filter((node) => node.kind === 'route')
    expect(routes.map((node) => node.key).sort()).toEqual(
      [
        route('GET', '/api/health'),
        route('GET', '/api/healthz'),
        route('GET', '/api/users'),
        route('GET', '/api/users/:id'),
        route('POST', '/api/users'),
        route('PATCH', '/api/users/:id'),
        route('DELETE', '/api/users/:id'),
        route('GET', '/api/articles'),
        route('GET', '/api/posts'),
        route('POST', '/api/articles'),
        route('POST', '/api/posts'),
      ].sort(),
    )
    expect(routes.find((node) => node.key === route('DELETE', '/api/users/:id'))).toMatchObject({
      route: { method: 'DELETE', path: '/api/users/:id' },
      path: 'src/users/users.controller.ts',
    })
  })

  it('links each route to the controller method that serves it', async () => {
    const { map } = await nestMap()
    expect(edgesOf(map, 'serves')).toEqual(
      [
        `${ARTICLES}.create -> ${route('POST', '/api/articles')}`,
        `${ARTICLES}.create -> ${route('POST', '/api/posts')}`,
        `${ARTICLES}.list -> ${route('GET', '/api/articles')}`,
        `${ARTICLES}.list -> ${route('GET', '/api/posts')}`,
        `${HEALTH}.check -> ${route('GET', '/api/health')}`,
        `${HEALTH}.check -> ${route('GET', '/api/healthz')}`,
        `${USERS}.create -> ${route('POST', '/api/users')}`,
        `${USERS}.findAll -> ${route('GET', '/api/users')}`,
        `${USERS}.findOne -> ${route('GET', '/api/users/:id')}`,
        `${USERS}.remove -> ${route('DELETE', '/api/users/:id')}`,
        `${USERS}.update -> ${route('PATCH', '/api/users/:id')}`,
      ].sort(),
    )
  })

  it('reads the TypeORM entities as tables with their columns', async () => {
    const { map } = await nestMap()
    const columns = (table: string) =>
      map.nodes
        .filter((node) => node.kind === 'column' && node.key.startsWith(`${tableKey(table)}.`))
        .map((node) => [node.name, node.column?.type, node.column?.nullable])
    expect(map.nodes.filter((node) => node.kind === 'table').map((node) => node.key)).toEqual([
      tableKey('article'),
      tableKey('users'),
    ])
    expect(columns('users')).toEqual([
      ['createdAt', 'timestamp', undefined],
      ['display_name', 'varchar(80)', true],
      ['email', undefined, undefined],
      ['id', 'uuid', false],
      ['role', 'enum(3)', undefined],
      ['updatedAt', 'timestamp', undefined],
    ])
    expect(columns('article')).toEqual([
      ['author_id', undefined, undefined],
      ['body', 'text', undefined],
      ['id', 'integer', false],
      ['status', 'enum(2)', undefined],
      ['title', undefined, undefined],
    ])
  })

  it('links each entity to its table and to the entities it relates to', async () => {
    const { map } = await nestMap()
    const user = 'src/users/entities/user.entity.ts#User'
    const article = 'src/articles/entities/article.entity.ts#Article'
    expect(edgesOf(map, 'references')).toEqual(
      expect.arrayContaining([
        `${user} -> ${tableKey('users')}`,
        `${article} -> ${tableKey('article')}`,
        `${user} -> ${article}`,
        `${article} -> ${user}`,
      ]),
    )
  })

  it('reads the class-validator DTOs as validators of the routes that take them', async () => {
    const { map } = await nestMap()
    expect(
      map.nodes
        .filter((node) => node.kind === 'validator')
        .map((node) => node.key)
        .sort(),
    ).toEqual([
      'src/articles/dto/create-article.dto.ts#CreateArticleDto',
      'src/articles/dto/list-articles.dto.ts#ListArticlesDto',
      'src/users/dto/create-user.dto.ts#CreateUserDto',
      'src/users/dto/update-user.dto.ts#UpdateUserDto',
    ])
    expect(edgesOf(map, 'validates')).toEqual(
      [
        `src/articles/dto/create-article.dto.ts#CreateArticleDto -> ${route('POST', '/api/articles')}`,
        `src/articles/dto/create-article.dto.ts#CreateArticleDto -> ${route('POST', '/api/posts')}`,
        `src/articles/dto/list-articles.dto.ts#ListArticlesDto -> ${route('GET', '/api/articles')}`,
        `src/articles/dto/list-articles.dto.ts#ListArticlesDto -> ${route('GET', '/api/posts')}`,
        `src/users/dto/create-user.dto.ts#CreateUserDto -> ${route('POST', '/api/users')}`,
        `src/users/dto/update-user.dto.ts#UpdateUserDto -> ${route('PATCH', '/api/users/:id')}`,
      ].sort(),
    )
    // The enum an `@IsEnum` checks against: its node, never its values.
    expect(edgesOf(map, 'references')).toEqual(
      expect.arrayContaining([
        'src/users/dto/create-user.dto.ts#CreateUserDto -> src/users/role.enum.ts#Role',
        'src/articles/dto/create-article.dto.ts#CreateArticleDto -> src/articles/article-status.ts#ArticleStatus',
      ]),
    )
  })

  it('reads the guards: @UseGuards on a class and a method, and the APP_GUARD provider', async () => {
    const { map } = await nestMap()
    expect(
      map.nodes
        .filter((node) => node.kind === 'guard')
        .map((node) => node.key)
        .sort(),
    ).toEqual([JWT, ROLES, THROTTLE])
    const guards = edgesOf(map, 'guards')
    const guarding = (guard: string) =>
      guards.filter((edge) => edge.startsWith(`${guard} -> `)).map((edge) => edge.split(' -> ')[1])
    expect(guarding(JWT).sort()).toEqual(
      [
        route('GET', '/api/users'),
        route('GET', '/api/users/:id'),
        route('POST', '/api/users'),
        route('PATCH', '/api/users/:id'),
        route('DELETE', '/api/users/:id'),
        route('POST', '/api/articles'),
        route('POST', '/api/posts'),
      ].sort(),
    )
    expect(guarding(ROLES).sort()).toEqual(
      [route('POST', '/api/users'), route('DELETE', '/api/users/:id')].sort(),
    )
    // A global guard protects every route of the app.
    expect(guarding(THROTTLE)).toHaveLength(11)
  })

  it('makes the folder of each @Module a domain, the root module none', async () => {
    const { map } = await nestMap()
    expect(
      map.nodes
        .filter((node) => node.kind === 'domain')
        .map((node) => [node.key, node.name])
        .sort(),
    ).toEqual([
      ['domain:src/articles', 'articles'],
      ['domain:src/auth', 'auth'],
      ['domain:src/mail', 'mail'],
      ['domain:src/users', 'users'],
    ])
    const contains = edgesOf(map, 'contains')
    expect(contains).toContain('domain:src/users -> src/users/dto/create-user.dto.ts')
    expect(contains).toContain('app:. -> src/health/health.controller.ts')
  })

  it('reads a bull processor as a job, dispatched by the code that adds to its queue', async () => {
    const { map } = await nestMap()
    const processor = 'src/mail/mail.processor.ts#MailProcessor'
    expect(map.nodes.find((node) => node.key === processor)?.entry).toBe('job')
    expect(edgesOf(map, 'dispatches')).toEqual([
      `src/users/users.service.ts#UsersService.create -> ${processor}`,
    ])
  })

  it('hashes the spans of 128 bytes or more, and no shorter one (O18)', async () => {
    const { map } = await nestMap()
    const text = readFileSync(join(NEST_FIXTURE, 'src/users/entities/user.entity.ts'), 'utf8')
    const start = text.indexOf('@Entity(')
    const end = text.lastIndexOf('}') + 1
    const users = map.nodes.find((node) => node.key === tableKey('users'))
    expect(users?.contentHash).toBe(
      createHash('sha256').update(text.slice(start, end), 'utf8').digest('hex'),
    )
    // `@Column()\n  title: string` is shorter than 128 bytes: no hash.
    const title = map.nodes.find((node) => node.key === `${tableKey('article')}.title`)
    expect(title).toBeDefined()
    expect(title?.contentHash).toBeUndefined()
  })
})

describe('NestJS and TypeORM naming', () => {
  it('joins paths as the router does', () => {
    expect(joinNestPath(['', ''])).toBe('/')
    expect(joinNestPath(['/v1/', 'users', '/:id/'])).toBe('/v1/users/:id')
    expect(joinNestPath(['api', '', 'health'])).toBe('/api/health')
  })

  it("names a table as TypeORM's default naming strategy does", () => {
    expect(typeormTableName('User')).toBe('user')
    expect(typeormTableName('UserProfile')).toBe('user_profile')
    expect(typeormTableName('APIKey')).toBe('api_key')
    expect(typeormTableName('A'.repeat(300))).toBeUndefined()
  })
})
