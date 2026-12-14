import { describe, expect, it } from 'vitest'
import { lucidTableName } from './adonis/models.ts'
import { contentHash } from './content-hash.ts'
import { extractFromRepository, readFileFacts } from './extract.ts'
import { parseJsonc } from './jsonc.ts'
import { isPackageName, readLayout } from './project.ts'
import { emptySkipCounts } from './repository.ts'
import { urlHost } from './services.ts'

const ROUTER = `import router from '@adonisjs/core/services/router'\n`
/** A package that declares AdonisJS: the AdonisJS readers run on its files. */
const ADONIS_MANIFEST = '{"name":"app","dependencies":{"@adonisjs/core":"7.0.0"}}'

function routesOf(source: string) {
  const { file } = readFileFacts('start/routes.ts', `${ROUTER}${source}`)
  return (file.facts?.routes ?? []).map((route) => {
    const controller = route.handler?.controller
    const name = controller && 'specifier' in controller ? controller.specifier : controller?.local
    return `${route.method} ${route.path} ${name ?? '-'}.${route.handler?.method ?? '-'}`
  })
}

describe('routes', () => {
  it('builds resources as the router does: actions, nesting, apiOnly, only, except, params', () => {
    expect(routesOf(`router.resource('posts', () => import('#c/posts'))`)).toEqual([
      'GET /posts #c/posts.index',
      'GET /posts/create #c/posts.create',
      'POST /posts #c/posts.store',
      'GET /posts/:id #c/posts.show',
      'GET /posts/:id/edit #c/posts.edit',
      'PUT /posts/:id #c/posts.update',
      'PATCH /posts/:id #c/posts.update',
      'DELETE /posts/:id #c/posts.destroy',
    ])
    expect(
      routesOf(`router.resource('posts.comments', C).apiOnly().only(['index', 'show'])`),
    ).toEqual(['GET /posts/:post_id/comments -.-', 'GET /posts/:post_id/comments/:id -.-'])
    expect(
      routesOf(
        `router.resource('users.photos', () => import('#c/p')).except(['create', 'edit', 'update', 'destroy']).params({ users: 'account' })`,
      ),
    ).toEqual([
      'GET /users/:account/photos #c/p.index',
      'POST /users/:account/photos #c/p.store',
      'GET /users/:account/photos/:id #c/p.show',
    ])
  })

  it('prepends group prefixes the way the router does, innermost first', () => {
    const source = `
      router.group(() => {
        router.group(() => {
          router.get('/', [() => import('#c/a'), 'list'])
          router.route('/b', ['GET', 'post'], '#c/b.handle').prefix('/r')
        }).prefix('v1')
      }).prefix('/api/')
      router.any('/c', [() => import('#c/c')])
      router.get('/inline', async () => 'ok')
      router.get(path, [() => import('#c/d'), 'show'])
    `
    expect(routesOf(source)).toEqual([
      'GET /api/v1 #c/a.list',
      'GET /api/v1/r/b #c/b.handle',
      'POST /api/v1/r/b #c/b.handle',
      'ANY /c #c/c.handle',
      'GET /inline -.-',
    ])
  })

  it('reads nothing from a file that does not import the router', () => {
    expect(
      readFileFacts('a.ts', `router.get('/x', [() => import('#c/x'), 'show'])`).file.facts?.routes,
    ).toEqual([])
  })
})

describe('migrations', () => {
  const migration = (up: string) =>
    readFileFacts(
      'database/migrations/1_x.ts',
      `import { BaseSchema } from '@adonisjs/lucid/schema'
       export default class extends BaseSchema {
         protected tableName = 'posts'
         async up() { ${up} }
         async down() { this.schema.dropTable('posts') }
       }`,
    ).file.facts?.migration

  it('keeps a column type SQL could write, else the builder name; an enum by its count', () => {
    const operations = migration(`
      this.schema.createTable('posts', (table) => {
        table.specificType('a', 'varchar(255)[]')
        table.specificType('b', 'double precision')
        table.specificType('c', "int; DROP TABLE users; --")
        table.specificType('d', 'x'.repeat(10))
        table.specificType('e', '${'n'.repeat(70)}')
        table.specificType('f', 'text\\u202e')
        table.enum('g', [${Array.from({ length: 500 }, (_, i) => `'v${i}'`).join(', ')}])
        table.string('h', 254)
      })
    `)
    const [create] = operations ?? []
    expect(create?.kind === 'create' && create.columns.map((c) => [c.name, c.type])).toEqual([
      ['a', 'varchar(255)[]'],
      ['b', 'double precision'],
      ['c', 'specificType'],
      ['d', 'specificType'],
      ['e', 'specificType'],
      ['f', 'specificType'],
      ['g', 'enum(500)'],
      ['h', 'string(254)'],
    ])
  })

  it('reads createTable, alterTable, dropTable and renameTable from up() only', () => {
    const operations = migration(`
      this.schema.createTable(this.tableName, (table) => {
        table.increments('id')
        table.specificType('email', 'citext').notNullable()
        table.enum('state', ['draft', 'live'])
        table.timestamps(true)
      })
      this.schema.alterTable('posts', (t) => {
        t.dropColumn('state')
        t.renameColumn('email', 'mail')
        t.setNullable('mail')
        t.index('mail')
      })
      this.schema.renameTable('posts', 'articles')
      this.schema.dropTable('old')
      this.schema.raw('ALTER TABLE x ADD y int')
    `)
    expect(operations?.map((operation) => operation.kind)).toEqual([
      'create',
      'alter',
      'rename',
      'drop',
    ])
    const [create, alter] = operations ?? []
    expect(
      create?.kind === 'create' && create.columns.map((c) => [c.name, c.type, c.nullable]),
    ).toEqual([
      ['id', 'increments', false],
      ['email', 'citext', false],
      ['state', 'enum(2)', undefined],
      ['created_at', 'timestamp', undefined],
      ['updated_at', 'timestamp', undefined],
    ])
    expect(alter?.kind === 'alter' && [alter.dropped, alter.renamed, alter.nullable]).toEqual([
      ['state'],
      [['email', 'mail']],
      [['mail', true]],
    ])
  })

  it('is not read outside database/migrations/', () => {
    const { file } = readFileFacts(
      'app/x.ts',
      'export default class { async up() { this.schema.createTable("t", () => {}) } }',
    )
    expect(file.facts?.migration).toBeUndefined()
  })

  it('leaves a table renamed and dropped where the last migration leaves it', () => {
    const files = [
      { path: 'package.json', text: ADONIS_MANIFEST },
      ...[
        `this.schema.createTable('a', (t) => { t.string('x') })`,
        `this.schema.renameTable('a', 'b'); this.schema.createTable('gone', (t) => { t.string('y') })`,
        `this.schema.dropTable('gone')`,
      ].map((up, index) => ({
        path: `database/migrations/${index}_m.ts`,
        text: `export default class extends BaseSchema { async up() { ${up} } }`,
      })),
    ]
    const result = extractFromRepository({ files, skipped: emptySkipCounts(), bytes: 0 })
    expect(
      result.ok && result.map.nodes.filter((node) => node.kind !== 'app').map((node) => node.key),
    ).toEqual(['table:b', 'table:b.x'])
  })
})

describe('models, validators, calls', () => {
  it("names a model's table as Lucid does", () => {
    expect(lucidTableName('User')).toBe('users')
    expect(lucidTableName('CodeMap')).toBe('code_maps')
    expect(lucidTableName('Category')).toBe('categories')
    expect(lucidTableName('Box')).toBe('boxes')
    expect(lucidTableName('APIToken')).toBe('api_tokens')
  })

  it('reads outbound calls the code names: known services and fetch to a literal host', () => {
    const { file } = readFileFacts(
      'app/x.ts',
      `import drive from '@adonisjs/drive/services/main'
       import type { Sandbox as S } from 'e2b'
       import { Sandbox } from 'e2b'
       export async function save() { await drive.use('s3').put('a', 'b') }
       export class Box { async open() { return Sandbox.create() } }
       export async function hook(id: string) { await fetch(\`https://hooks.example.com/\${id}\`) }
       export async function dynamic(url: string) { await fetch(url) }`,
    )
    expect(file.facts?.usages).toEqual([
      { kind: 'call', external: 'drive', from: 'save' },
      { kind: 'call', external: 'e2b', from: 'Box.open' },
      { kind: 'call', external: 'hooks.example.com', from: 'hook' },
    ])
  })

  it('keeps only absolute http(s) URLs with a dotted host', () => {
    expect(urlHost('https://api.github.com/repos')).toBe('api.github.com')
    expect(urlHost('http://Example.COM:8080?x')).toBe('example.com')
    expect(urlHost('https://localhost/x')).toBeUndefined()
    expect(urlHost('/relative')).toBeUndefined()
    expect(urlHost('ftp://files.example.com')).toBeUndefined()
  })
})

describe('layout', () => {
  it('follows tsconfig extends inside the root only, and reads package imports', () => {
    const layout = readLayout([
      { path: 'package.json', text: '{"name":"root","devDependencies":{"turbo":"1.0.0"}}' },
      {
        path: 'tsconfig.base.json',
        text: '{ // comment\n "compilerOptions": { "baseUrl": ".", "paths": { "@lib/*": ["packages/lib/src/*"], }, } }',
      },
      { path: 'apps/web/package.json', text: '{"name":"web","dependencies":{"react":"19.0.0"}}' },
      { path: 'apps/web/tsconfig.json', text: '{"extends": "../../tsconfig.base.json"}' },
      { path: 'apps/api/package.json', text: '{"name":"api","imports":{"#app/*":"./app/*.js"}}' },
      {
        path: 'apps/api/tsconfig.json',
        text: '{"extends": "@adonisjs/tsconfig/tsconfig.app.json"}',
      },
      { path: 'apps/api/app/users/user.ts', text: '' },
      { path: 'packages/lib/src/a.ts', text: '' },
    ])
    expect(layout.apps).toEqual(['apps/api', 'apps/web'])
    expect(layout.aliases).toEqual([
      { scope: 'apps/api', pattern: '#app/*', target: 'apps/api/app/*.js' },
      { scope: 'apps/web', pattern: '@lib/*', target: 'packages/lib/src/*' },
    ])
    expect(layout.dependencies).toEqual(['react', 'turbo'])
    expect(layout.resolve('apps/api/start/routes.ts', '#app/users/user')).toBe(
      'apps/api/app/users/user.ts',
    )
    expect(layout.resolve('apps/web/src/x.ts', '@lib/a')).toBe('packages/lib/src/a.ts')
    expect(layout.resolve('apps/api/start/routes.ts', '#app/../../web/x')).toBeUndefined()
    expect(layout.packageOf('apps/api/app/users/user.ts')).toBe('apps/api')
    expect(layout.appOf('scripts/x.ts')).toBeUndefined()
  })

  it('reads JSON with comments and trailing commas, and refuses anything else', () => {
    expect(parseJsonc('{ "a": "// not a comment", /* c */ "b": [1, 2,], }')).toEqual({
      a: '// not a comment',
      b: [1, 2],
    })
    expect(parseJsonc('{ a: 1 }')).toBeNull()
  })
})

describe('contentHash (O18)', () => {
  it('hashes a text of hashMinBytes or more, and nothing shorter', () => {
    expect(contentHash('x'.repeat(127))).toBeUndefined()
    expect(contentHash('x'.repeat(128))).toMatch(/^[0-9a-f]{64}$/)
    // Bytes, not characters: 64 two-byte characters are 128 bytes.
    expect(contentHash('é'.repeat(64))).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('package names', () => {
  it('keeps a name npm accepts, else names the package by its folder', () => {
    const layout = readLayout([
      { path: 'package.json', text: '{"name":"root","workspaces":["apps/*"]}' },
      { path: 'apps/a/package.json', text: '{"name":"@scope/a-b.c"}' },
      { path: 'apps/b/package.json', text: '{"name":"Bad Name\\n<script>"}' },
      { path: 'apps/c/package.json', text: `{"name":"${'x'.repeat(300)}"}` },
      { path: 'apps/d/package.json', text: '{"name":"d\\u202e"}' },
    ])
    expect(['apps/a', 'apps/b', 'apps/c', 'apps/d'].map(layout.packageName)).toEqual([
      '@scope/a-b.c',
      'b',
      'c',
      'd',
    ])
    expect(isPackageName('@coreloom-uml/code-extract')).toBe(true)
    expect(isPackageName('UPPER')).toBe(false)
  })
})
