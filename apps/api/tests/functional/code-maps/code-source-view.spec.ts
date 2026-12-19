import { generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import limiter from '@adonisjs/limiter/services/main'
import redis from '@adonisjs/redis/services/main'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import type { CreatedApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'
import { REPOSITORY_SANDBOX } from '#app/assistant/constants/repository'
import {
  cloneCredential,
  cloneKillSeconds,
  cloneSecretFile,
  READ_FILE,
} from '#app/assistant/services/repository-commands'
import RepositorySandbox, {
  type OpenRepositorySandbox,
} from '#app/assistant/services/repository-sandbox'
import {
  CODE_PANEL_CLIENT_HEADER,
  CODE_SOURCE_VIEW_LIMITS,
  CodeMapStatus,
} from '#app/code-maps/constants/code-map'
import CodeMap from '#app/code-maps/models/code-map'
import {
  acquireSourceView,
  releaseSourceView,
  sourceViewLockKey,
} from '#app/code-maps/services/code-source-view-lock'
import type { CodeSourceViewOutput } from '#app/code-maps/validators/code-map-source-output'
import type { CodeMapOutput } from '#app/code-maps/validators/code-maps-output'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import GithubRepositoryGrant from '#app/github/models/github-repository-grant'
import GithubApi, { type GithubResult } from '#app/github/services/github-api'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import env from '#start/env'
import { codeSourceViewHourKey } from '#start/limiter'
import {
  FakeSourceSandboxes,
  type SourceAnswer,
  type SourceRead,
} from '#tests/helpers/fake-source-sandbox'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { captureLogs, dumpDatabase } from '#tests/helpers/leaks'

/**
 * The code panel's route, `GET /code-maps/:id/source`: one file of the map's repository at its
 * commit, for the owner's session only. E2B and GitHub are never reached: `RepositorySandbox` and
 * `GithubApi` are swapped for fakes that record, in one list, the order of what was asked.
 */

type Client = TestContext['client']

const json = { accept: 'application/json' }
/** What the web sends with every code panel read. */
const PANEL = { ...json, [CODE_PANEL_CLIENT_HEADER.name]: CODE_PANEL_CLIENT_HEADER.value }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 0, rules: [] }
const TOKEN = 'ghs_viewSourceInstallationToken0001'
/** Words found nowhere else, so that a leak cannot be a coincidence. */
const MARKER = 'Quorvexa-panel-7c1d'
const SOURCE = ['export default class X {', `  // ${MARKER}`, '  run() {}', '}', ''].join('\n')
const FILE = 'apps/api/app/architectures/controllers/architectures-controller.ts'
const REPOSITORY = 'https://github.com/acme/shop'
const COMMIT = 'abc1234def5678abc1234def5678abc1234def56'

const GRAPH = readFileSync(app.makePath('../../packages/codemap/fixtures/adonis-graph.json'))

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const APP_ENV = {
  GITHUB_APP_ID: '123456',
  GITHUB_APP_SLUG: 'coreloom-uml-test',
  GITHUB_APP_CLIENT_ID: 'Iv23liTestClient',
  GITHUB_APP_CLIENT_SECRET: 'client-secret-for-tests',
  GITHUB_APP_PRIVATE_KEY: privateKey
    .export({ type: 'pkcs1', format: 'pem' })
    .toString()
    .replaceAll('\n', '\\n'),
  GITHUB_APP_WEBHOOK_SECRET: 'webhook-secret-for-tests',
} as const

/** Swaps the GitHub App's settings in, and back out after the test. */
function withGithubApp() {
  const keys = Object.keys(APP_ENV) as (keyof typeof APP_ENV)[]
  const previous = keys.map((key) => [key, env.get(key as never)] as const)
  for (const key of keys) env.set(key as never, APP_ENV[key] as never)
  return () => {
    for (const [key, value] of previous) env.set(key as never, (value ?? '') as never)
  }
}

/** The sandboxes of `fake-source-sandbox.ts`, noting the credential written and the kill too. */
class OrderedSandboxes extends FakeSourceSandboxes {
  override async create(): Promise<OpenRepositorySandbox | null> {
    const sandbox = await super.create()
    if (!sandbox) return null
    return {
      ...sandbox,
      writeSecret: (path, content, related) => {
        this.events.push('credential')
        return sandbox.writeSecret(path, content, related)
      },
    }
  }

  override async kill() {
    this.events.push('kill')
    return super.kill()
  }
}

class FakeGithubApi extends GithubApi {
  sandboxes!: OrderedSandboxes
  revoked: string[] = []
  access: GithubResult<boolean> = { ok: true, value: true }
  /** Each file read: the path and whether the fetch before it held the token. */
  reads: { path: string; token: boolean }[] = []
  answer: (path: string) => SourceAnswer = () => SOURCE

  read({ path, credential }: SourceRead): SourceAnswer {
    this.reads.push({ path, token: credential === cloneCredential(TOKEN) })
    return this.answer(path)
  }

  override async installationToken(): Promise<GithubResult<string>> {
    this.sandboxes.events.push('token')
    return { ok: true, value: TOKEN }
  }

  override async canRead() {
    this.sandboxes.events.push('canRead')
    return this.access
  }

  override async revokeInstallationToken(token: string): Promise<GithubResult<unknown>> {
    this.sandboxes.events.push('revoke')
    this.revoked.push(token)
    return { ok: true, value: null }
  }
}

function useFakes() {
  const github = new FakeGithubApi()
  github.sandboxes = new OrderedSandboxes((read) => github.read(read))
  app.container.swap(GithubApi, () => github)
  app.container.swap(RepositorySandbox, () => github.sandboxes)
  return github
}

async function makeUser(prefix = 'panel') {
  return User.create({
    email: `${prefix}-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
}

/** A user with `code-maps` and `code-graph` on and a ready map of `REPOSITORY` at `COMMIT`. */
async function setup(client: Client) {
  const user = await makeUser()
  await updateFlag(FeatureFlagKey.CodeMaps, ON, user)
  await updateFlag(FeatureFlagKey.CodeGraph, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  const response = await client
    .post(`/projects/${project.id}/code-maps`)
    .headers(json)
    .loginAs(user)
    .file('file', GRAPH, { filename: 'graph.json' })
  response.assertStatus(201)
  const codeMap = await CodeMap.findOrFail(
    (response.body() as { codeMap: CodeMapOutput }).codeMap.id,
  )
  await codeMap.merge({ repositoryUrl: REPOSITORY, commitSha: COMMIT }).save()
  return { user, project, codeMap }
}

function grant(user: User) {
  return GithubRepositoryGrant.create({
    userId: user.id,
    githubUserId: 501,
    githubLogin: 'octo',
    installationId: 77,
    repositoryId: 9001,
    owner: 'Acme',
    name: 'Shop',
    private: true,
    defaultBranch: 'main',
  })
}

function sourceUrl(
  codeMapId: number,
  query: Record<string, string | number | undefined> = { path: FILE },
) {
  const params = new URLSearchParams(
    Object.entries(query).flatMap(([key, value]) =>
      value === undefined ? [] : [[key, String(value)]],
    ),
  )
  return `/code-maps/${codeMapId}/source?${params.toString()}`
}

function view(
  client: Client,
  user: User,
  codeMapId: number,
  query?: Record<string, string | number | undefined>,
) {
  return client.get(sourceUrl(codeMapId, query)).headers(PANEL).loginAs(user)
}

/** An `Authorization` header for a new API token of `user` with these abilities. */
async function bearer(client: Client, user: User, abilities: string[]) {
  const token = await client
    .post('/account/api-tokens')
    .headers(json)
    .loginAs(user)
    .json({ name: 'CLI', abilities, expiresInDays: 30 })
  token.assertStatus(201)
  return `Bearer ${(token.body() as CreatedApiTokenOutput).secret}`
}

test.group('Code maps - the code panel', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => withGithubApp())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })
  group.each.teardown(() => {
    app.container.restore(GithubApi)
    app.container.restore(RepositorySandbox)
  })

  test('the owner reads a whole file, then a range, with no-store and no ETag', async ({
    client,
    assert,
  }) => {
    const { user, codeMap } = await setup(client)
    const github = useFakes()

    const whole = await view(client, user, codeMap.id)
    whole.assertStatus(200)
    assert.equal(whole.header('cache-control'), 'no-store')
    assert.isUndefined(whole.header('etag'))
    assert.deepEqual(whole.body() as CodeSourceViewOutput, {
      codeMapId: codeMap.id,
      path: FILE,
      commitSha: COMMIT,
      text: SOURCE,
      from: 1,
      to: 4,
      lineCount: 4,
      absence: null,
    })

    const range = await view(client, user, codeMap.id, { path: FILE, from: 2, to: 3 })
    range.assertStatus(200)
    assert.equal(range.header('cache-control'), 'no-store')
    assert.deepEqual(range.body() as CodeSourceViewOutput, {
      codeMapId: codeMap.id,
      path: FILE,
      commitSha: COMMIT,
      text: `  // ${MARKER}\n  run() {}`,
      from: 2,
      to: 3,
      lineCount: 4,
      absence: null,
    })

    // A range past the end is cut at the last line; one starting past it has no text.
    const past = await view(client, user, codeMap.id, { path: FILE, from: 3, to: 300 })
    assert.include(past.body(), { from: 3, to: 4, text: '  run() {}\n}' })
    const after = await view(client, user, codeMap.id, { path: FILE, from: 5, to: 6 })
    after.assertStatus(200)
    assert.include(after.body(), { text: null, absence: 'out_of_range' })

    // A public repository: no token is made; one sandbox per read, each killed.
    assert.notInclude(github.sandboxes.events, 'token')
    assert.lengthOf(github.sandboxes.fetches, 4)
    assert.equal(github.sandboxes.killed, 4)
    assert.deepEqual(github.sandboxes.fetches[0], {
      REPO_ROOT: REPOSITORY_SANDBOX.root,
      REPO_URL: `${REPOSITORY}.git`,
      REPO_COMMIT: COMMIT,
      ...cloneKillSeconds(CODE_SOURCE_VIEW_LIMITS.cloneTimeoutMs),
    })
    assert.deepEqual(
      github.reads.map((read) => read.path),
      [FILE, FILE, FILE, FILE],
    )
  })

  test('another account, an API token even with write, no session, and a flag off: never the text', async ({
    client,
    assert,
  }) => {
    const { user, codeMap } = await setup(client)
    const github = useFakes()

    const other = await makeUser('intruder')
    await updateFlag(FeatureFlagKey.CodeMaps, ON, other)
    await updateFlag(FeatureFlagKey.CodeGraph, ON, other)
    const intruder = await view(client, other, codeMap.id)
    intruder.assertStatus(404)
    assert.deepEqual(intruder.body(), { error: { message: 'Code map not found' } })

    for (const abilities of [['read'], ['read', 'write']]) {
      const authorization = await bearer(client, user, abilities)
      const token = await client.get(sourceUrl(codeMap.id)).headers({ ...PANEL, authorization })
      token.assertStatus(404)
      assert.deepEqual(token.body(), { error: { message: 'Not found' } })
    }
    // No session (a share link's reader has none): refused before anything is read.
    ;(await client.get(sourceUrl(codeMap.id)).headers(json)).assertStatus(401)

    for (const flag of [FeatureFlagKey.CodeGraph, FeatureFlagKey.CodeMaps]) {
      await updateFlag(flag, OFF, user)
      const off = await view(client, user, codeMap.id)
      off.assertStatus(404)
      assert.deepEqual(off.body(), { error: { message: 'Not found' } })
      await updateFlag(flag, ON, user)
    }

    assert.lengthOf(github.sandboxes.runs, 0)
    assert.equal(github.sandboxes.killed, 0)
  })

  test('the MCP server offers no tool that reads a file of the repository', async ({
    client,
    assert,
  }) => {
    const { user, codeMap } = await setup(client)
    const github = useFakes()
    await updateFlag(FeatureFlagKey.McpServer, ON, user)
    await updateFlag(FeatureFlagKey.ArchitectureModel, ON, user)
    await updateFlag(FeatureFlagKey.DesignRecords, ON, user)
    const authorization = await bearer(client, user, ['read', 'write'])

    const listed = await client
      .post('/mcp')
      .header('accept', 'application/json, text/event-stream')
      .header('authorization', authorization)
      .json({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    listed.assertStatus(200)
    const tools = listed.body().result.tools as { name: string; description?: string }[]
    assert.isAbove(tools.length, 0)
    for (const tool of tools) {
      assert.notMatch(tool.name, /source|file/i)
    }
    const called = await client
      .post('/mcp')
      .header('accept', 'application/json, text/event-stream')
      .header('authorization', authorization)
      .json({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'get_source', arguments: { codeMapId: codeMap.id, path: FILE } },
      })
    assert.notInclude(JSON.stringify(called.body()), MARKER)
    assert.lengthOf(github.sandboxes.runs, 0)
  })

  test('a path that is not a file of the map is 404, and no sandbox starts', async ({
    client,
    assert,
  }) => {
    const { user, codeMap } = await setup(client)
    const github = useFakes()
    for (const path of [
      'apps/api/app/architectures/controllers',
      'apps/api/app/architectures/controllers/',
      `${FILE}#ArchitecturesController`,
      'apps/api/.env',
      `../${FILE}`,
      `/${FILE}`,
      `./${FILE}`,
      `apps/api/app/architectures/controllers/../../../../${FILE}`,
      'module:@adonisjs/core',
    ]) {
      const response = await view(client, user, codeMap.id, { path })
      response.assertStatus(404)
      assert.deepEqual(response.body(), { error: { message: 'No file of this map has this path' } })
    }
    ;(await view(client, user, codeMap.id, { path: '' })).assertStatus(422)
    ;(await view(client, user, codeMap.id, { path: 'a'.repeat(401) })).assertStatus(422)
    assert.lengthOf(github.sandboxes.runs, 0)
    assert.equal(github.sandboxes.killed, 0)
  })

  test(`a range of more than ${String(CODE_SOURCE_VIEW_LIMITS.lines)} lines, or not a range, is a 422`, async ({
    client,
    assert,
  }) => {
    const { user, codeMap } = await setup(client)
    const github = useFakes()
    const lines = CODE_SOURCE_VIEW_LIMITS.lines
    for (const query of [
      { from: 1, to: lines + 1 },
      { from: 10, to: 10 + lines },
      { from: 5, to: 4 },
      { from: 0, to: 3 },
      { from: 1.5, to: 3 },
      { from: 1 },
      { to: 3 },
    ]) {
      const response = await view(client, user, codeMap.id, { path: FILE, ...query })
      response.assertStatus(422)
    }
    assert.lengthOf(github.sandboxes.runs, 0)
    ;(await view(client, user, codeMap.id, { path: FILE, from: 1, to: lines })).assertStatus(200)
  })

  test('a binary, empty, too large or missing file, a map without repository or commit: why, no text', async ({
    client,
    assert,
  }) => {
    const { user, codeMap } = await setup(client)
    const github = useFakes()
    const absence = async () => {
      const response = await view(client, user, codeMap.id)
      response.assertStatus(200)
      assert.equal(response.header('cache-control'), 'no-store')
      const body = response.body() as CodeSourceViewOutput
      assert.isNull(body.text)
      assert.notProperty(body, 'from')
      return body.absence
    }

    // `READ_FILE` fails on a binary or empty file, or none at that path.
    github.answer = () => null
    assert.equal(await absence(), 'not_text')
    github.answer = () => 'x'.repeat(CODE_SOURCE_VIEW_LIMITS.fileBytes + 1)
    assert.equal(await absence(), 'too_large')
    github.answer = () => `binary\u0000${MARKER}`
    assert.equal(await absence(), 'not_text')
    github.answer = () => 'gone'
    assert.equal(await absence(), 'unreadable')
    github.answer = () => SOURCE
    github.sandboxes.fetchExitCode = 1
    assert.equal(await absence(), 'unreadable')
    github.sandboxes.fetchExitCode = 0
    github.sandboxes.available = false
    assert.equal(await absence(), 'unreadable')
    github.sandboxes.available = true

    // Exactly the limit is answered.
    github.answer = () => 'y'.repeat(CODE_SOURCE_VIEW_LIMITS.fileBytes)
    const full = await view(client, user, codeMap.id)
    assert.equal((full.body() as CodeSourceViewOutput).absence, null)

    const killed = github.sandboxes.killed
    await codeMap.merge({ commitSha: null }).save()
    assert.equal(await absence(), 'no_commit')
    await codeMap.merge({ commitSha: COMMIT, repositoryUrl: null }).save()
    assert.equal(await absence(), 'no_repository')
    assert.equal(github.sandboxes.killed, killed)

    await codeMap.merge({ status: CodeMapStatus.Running }).save()
    ;(await view(client, user, codeMap.id)).assertStatus(409)
  })

  test('a private repository: grant checked first, token to the fetch only, revoked, sandbox killed', async ({
    client,
    assert,
  }) => {
    const { user, codeMap } = await setup(client)
    await grant(user)
    const github = useFakes()

    const response = await view(client, user, codeMap.id)
    response.assertStatus(200)
    assert.equal((response.body() as CodeSourceViewOutput).text, SOURCE)
    assert.deepEqual(github.sandboxes.events, [
      'token',
      'canRead',
      'credential',
      'fetch',
      'revoke',
      'read',
      'kill',
    ])
    assert.deepEqual(github.revoked, [TOKEN])
    // Through a file the fetch reads and removes, never a command line or an environment.
    assert.deepEqual(github.sandboxes.writes, [
      { path: cloneSecretFile(REPOSITORY_SANDBOX.root), content: cloneCredential(TOKEN) },
    ])
    for (const secret of [TOKEN, cloneCredential(TOKEN)]) {
      assert.notInclude(JSON.stringify(github.sandboxes.runs), secret)
      assert.notInclude(JSON.stringify(response.body()), secret)
    }
    assert.deepEqual(github.reads, [{ path: FILE, token: true }])
  })

  test('a private repository: revoked and killed when the read fails, nothing read without the grant', async ({
    client,
    assert,
  }) => {
    const { user, codeMap } = await setup(client)
    await grant(user)
    const github = useFakes()

    // The read throws in the sandbox.
    github.answer = () => {
      throw new Error('broken')
    }
    const thrown = await view(client, user, codeMap.id)
    thrown.assertStatus(200)
    assert.equal((thrown.body() as CodeSourceViewOutput).absence, 'unreadable')
    assert.deepEqual(github.sandboxes.events, [
      'token',
      'canRead',
      'credential',
      'fetch',
      'revoke',
      'read',
      'kill',
    ])
    assert.deepEqual(github.revoked, [TOKEN])

    // The fetch fails: revoked once all the same.
    github.answer = () => SOURCE
    github.sandboxes.events = []
    github.sandboxes.fetchExitCode = 1
    await view(client, user, codeMap.id)
    assert.deepEqual(github.sandboxes.events, [
      'token',
      'canRead',
      'credential',
      'fetch',
      'revoke',
      'kill',
    ])

    // The sandbox does not take the credential: no fetch at all.
    github.sandboxes.events = []
    github.sandboxes.fetchExitCode = 0
    github.sandboxes.writeFails = true
    await view(client, user, codeMap.id)
    assert.deepEqual(github.sandboxes.events, ['token', 'canRead', 'credential', 'kill', 'revoke'])
    github.sandboxes.writeFails = false

    // GitHub says the login no longer reads it: no sandbox, the grant dropped.
    github.sandboxes.events = []
    github.access = { ok: true, value: false }
    const refused = await view(client, user, codeMap.id)
    assert.equal((refused.body() as CodeSourceViewOutput).absence, 'unreadable')
    assert.deepEqual(github.sandboxes.events, ['token', 'canRead', 'revoke'])
    assert.isNull(await GithubRepositoryGrant.findBy('userId', user.id))
    assert.deepEqual(github.revoked, [TOKEN, TOKEN, TOKEN, TOKEN])
    assert.lengthOf(github.reads, 1)
  })

  test('the log line holds counts only: no path, no text; nothing is stored', async ({
    client,
    assert,
  }) => {
    const { user, codeMap } = await setup(client)
    await grant(user)
    useFakes()
    const logs = captureLogs()
    try {
      ;(await view(client, user, codeMap.id)).assertStatus(200)
      ;(await view(client, user, codeMap.id, { path: FILE, from: 2, to: 3 })).assertStatus(200)
    } finally {
      logs.restore()
    }
    const lines = logs.lines.filter((line) => line.includes('code source view'))
    assert.lengthOf(lines, 2)
    const [whole] = JSON.parse(lines[0] as string) as [Record<string, unknown>]
    assert.deepEqual(Object.keys(whole).sort(), [
      'bytes',
      'codeMapId',
      'durationMs',
      'lines',
      'outcome',
      'ranged',
    ])
    assert.include(whole, {
      codeMapId: codeMap.id,
      lines: 4,
      bytes: Buffer.byteLength(SOURCE),
      outcome: 'read',
      ranged: false,
    })
    const all = logs.lines.join('\n')
    for (const leak of [MARKER, 'architectures-controller', TOKEN, 'export default class']) {
      assert.notInclude(all, leak)
    }
    const database = await dumpDatabase()
    assert.notInclude(database, MARKER)
  })

  test(`past ${String(CODE_SOURCE_VIEW_LIMITS.perMinute)} reads a minute, 429; another user keeps theirs`, async ({
    client,
    assert,
  }) => {
    const { user, codeMap } = await setup(client)
    const github = useFakes()
    for (let read = 0; read < CODE_SOURCE_VIEW_LIMITS.perMinute; read += 1) {
      ;(await view(client, user, codeMap.id)).assertStatus(200)
    }
    const refused = await view(client, user, codeMap.id)
    refused.assertStatus(429)
    assert.notInclude(JSON.stringify(refused.body()), MARKER)
    assert.lengthOf(github.sandboxes.fetches, CODE_SOURCE_VIEW_LIMITS.perMinute)

    const other = await setup(client)
    ;(await view(client, other.user, other.codeMap.id)).assertStatus(200)
  })

  test(`past ${String(CODE_SOURCE_VIEW_LIMITS.perHour)} reads an hour, 429 without a sandbox`, async ({
    client,
    assert,
  }) => {
    const { user, codeMap } = await setup(client)
    const github = useFakes()
    ;(await view(client, user, codeMap.id)).assertStatus(200)
    // The hour's budget spent but for this one read: the minute's is still almost whole.
    const hourly = limiter.use({ requests: CODE_SOURCE_VIEW_LIMITS.perHour, duration: '1 hour' })
    await hourly.set(
      `code_source_view_hourly_${codeSourceViewHourKey(user.id)}`,
      CODE_SOURCE_VIEW_LIMITS.perHour,
      '1 hour',
    )
    const refused = await view(client, user, codeMap.id)
    refused.assertStatus(429)
    assert.lengthOf(github.sandboxes.fetches, 1)
  })

  test('one read at a time per user: 429 busy while one runs, given back after a failed read', async ({
    client,
    assert,
  }) => {
    const { user, codeMap } = await setup(client)
    const github = useFakes()
    const holder = await acquireSourceView(user.id)
    assert.isString(holder)
    // Held for at most the sandbox's life, should the process die mid-read.
    const ttl = await redis.ttl(sourceViewLockKey(user.id))
    assert.isAbove(ttl, 0)
    assert.isAtMost(ttl, CODE_SOURCE_VIEW_LIMITS.sandboxTimeoutMs / 1000)
    try {
      const busy = await view(client, user, codeMap.id)
      busy.assertStatus(429)
      assert.deepEqual(busy.body(), {
        error: { message: 'A file of the code panel is already being read', reason: 'busy' },
      })
      assert.lengthOf(github.sandboxes.runs, 0)
      // Another user is not held by it.
      const other = await setup(client)
      ;(await view(client, other.user, other.codeMap.id)).assertStatus(200)
    } finally {
      await releaseSourceView(user.id, holder as string)
    }

    // A read that fails gives the slot back.
    github.answer = () => {
      throw new Error('broken')
    }
    ;(await view(client, user, codeMap.id)).assertStatus(200)
    github.answer = () => SOURCE
    ;(await view(client, user, codeMap.id)).assertStatus(200)
    assert.equal(await redis.exists(sourceViewLockKey(user.id)), 0)
  })

  test('a read gives back only its own slot, never one taken since by another read', async ({
    assert,
  }) => {
    const user = await makeUser('lock')
    const key = sourceViewLockKey(user.id)
    const first = await acquireSourceView(user.id)
    assert.isString(first)
    assert.isNull(await acquireSourceView(user.id))
    // The first read's slot expires; a second read takes it.
    await redis.del(key)
    const second = await acquireSourceView(user.id)
    assert.isString(second)
    assert.notEqual(second, first)
    // The first read ends late: its release leaves the second read's slot in place.
    await releaseSourceView(user.id, first as string)
    assert.equal(await redis.get(key), second)
    assert.isNull(await acquireSourceView(user.id))
    await releaseSourceView(user.id, second as string)
    assert.equal(await redis.exists(key), 0)
  })
  test('a cross-site request reads 404 like a token: no client header, or not a fetch', async ({
    client,
    assert,
  }) => {
    const { user, codeMap } = await setup(client)
    const github = useFakes()
    const NOT_FOUND = { error: { message: 'Not found' } }

    const bare = await client.get(sourceUrl(codeMap.id)).headers(json).loginAs(user)
    bare.assertStatus(404)
    assert.deepEqual(bare.body(), NOT_FOUND)
    const wrong = await client
      .get(sourceUrl(codeMap.id))
      .headers({ ...json, [CODE_PANEL_CLIENT_HEADER.name]: 'cli' })
      .loginAs(user)
    wrong.assertStatus(404)
    for (const dest of ['image', 'script', 'document', 'iframe']) {
      const embedded = await client
        .get(sourceUrl(codeMap.id))
        .headers({ ...PANEL, 'sec-fetch-dest': dest })
        .loginAs(user)
      embedded.assertStatus(404)
      assert.deepEqual(embedded.body(), NOT_FOUND)
    }
    assert.lengthOf(github.sandboxes.runs, 0)
    // None of them spent the owner's budget: the minute's reads are all still there.
    for (let read = 0; read < CODE_SOURCE_VIEW_LIMITS.perMinute; read += 1) {
      const fetched = await client
        .get(sourceUrl(codeMap.id))
        .headers({ ...PANEL, 'sec-fetch-dest': 'empty' })
        .loginAs(user)
      fetched.assertStatus(200)
    }
  })

  test('CORS lets the client header through for the web only', async ({ client, assert }) => {
    const { codeMap } = await setup(client)
    const preflight = (origin: string) =>
      client
        .options(sourceUrl(codeMap.id))
        .header('origin', origin)
        .header('access-control-request-method', 'GET')
        .header('access-control-request-headers', CODE_PANEL_CLIENT_HEADER.name.toLowerCase())
    const web = new URL(env.get('FRONTEND_URL')).origin
    const allowed = await preflight(web)
    assert.equal(allowed.header('access-control-allow-origin'), web)
    assert.equal(allowed.header('access-control-allow-credentials'), 'true')
    assert.include(
      (allowed.header('access-control-allow-headers') ?? '').toLowerCase(),
      CODE_PANEL_CLIENT_HEADER.name.toLowerCase(),
    )
    const foreign = await preflight('https://evil.example')
    assert.isUndefined(foreign.header('access-control-allow-origin'))
  })

  test('a malformed path is refused before the map is read', async ({ client, assert }) => {
    const { user, codeMap } = await setup(client)
    const github = useFakes()
    // With the stored map gone, reading it would fail: a 404 proves it was never read.
    await drive.use().delete(codeMap.storageKey as string)
    for (const path of [
      `../${FILE}`,
      `/${FILE}`,
      'a//b.ts',
      'a\\b.ts',
      'C:/a.ts',
      'a/./b.ts',
      'a/',
    ]) {
      const response = await view(client, user, codeMap.id, { path })
      response.assertStatus(404)
      assert.deepEqual(response.body(), { error: { message: 'No file of this map has this path' } })
    }
    assert.lengthOf(github.sandboxes.runs, 0)
  })

  test(`READ_FILE runs with a timeout of ${String(CODE_SOURCE_VIEW_LIMITS.readTimeoutMs)} ms`, async ({
    client,
    assert,
  }) => {
    const { user, codeMap } = await setup(client)
    const github = useFakes()
    ;(await view(client, user, codeMap.id)).assertStatus(200)
    const read = github.sandboxes.runs.find((run) => run.command === READ_FILE)
    assert.equal(read?.timeoutMs, CODE_SOURCE_VIEW_LIMITS.readTimeoutMs)
    // A read that outlives it is unreadable, not a file without text.
    github.answer = () => 'timeout'
    const late = await view(client, user, codeMap.id)
    late.assertStatus(200)
    assert.include(late.body(), { text: null, absence: 'unreadable' })
  })
})
