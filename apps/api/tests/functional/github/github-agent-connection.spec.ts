import { createHmac, generateKeyPairSync } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import db from '@adonisjs/lucid/services/db'
import redis from '@adonisjs/redis/services/main'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import ApiToken from '#app/api-tokens/models/api-token'
import CodeMap from '#app/code-maps/models/code-map'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { GithubFailure } from '#app/github/constants/github'
import GithubAgentKey from '#app/github/models/github-agent-key'
import GithubUserToken from '#app/github/models/github-user-token'
import GithubApi, {
  type GithubAgentAccess,
  type GithubConnection,
  type GithubResult,
  type GithubUserTokens,
} from '#app/github/services/github-api'
import type { GithubAppConfig } from '#app/github/services/github-app-config'
import { createGithubAgentState, createGithubState } from '#app/github/services/github-state'
import { forgetUserTokens, withUserToken } from '#app/github/services/github-user-token'
import Project from '#app/projects/models/project'
import { listensOnLocalhostOnly } from '#app/shared/http/public-api-url'
import User from '#app/users/models/user'
import env from '#start/env'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { saveUserTokens } from '#tests/helpers/github-user-tokens'
import { captureLogs, dumpDatabase } from '#tests/helpers/leaks'

/**
 * The owner's GitHub authorization for their agents: kept sealed, refreshed once at a time, and
 * gone with everything made for it. GitHub is never called: `GithubApi` is swapped for a fake.
 */

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const PASSWORD = 'a-very-strong-passphrase'
const CODE = 'a1b2c3d4e5f6'
const WEBHOOK_SECRET = 'webhook-secret-for-tests'
const HOUR_MS = 3_600_000
const OCTO = { id: 501, login: 'octo' }
const HUBOT = { id: 502, login: 'hubot' }
/** In every fake token, so one search proves none leaked. */
const MARK = 'NeverShown'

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
  GITHUB_APP_WEBHOOK_SECRET: WEBHOOK_SECRET,
}

function withEnv(values: Record<string, string>) {
  const previous = Object.keys(values).map((key) => [key, env.get(key as never)] as const)
  for (const [key, value] of Object.entries(values)) env.set(key as never, value as never)
  return () => {
    for (const [key, value] of previous) env.set(key as never, (value ?? '') as never)
  }
}

function pair(name: string, hours = 8): GithubUserTokens {
  return {
    accessToken: `ghu_${name}${MARK}`,
    expiresAt: new Date(Date.now() + hours * HOUR_MS),
    refreshToken: `ghr_${name}${MARK}`,
    refreshExpiresAt: new Date(Date.now() + 4000 * HOUR_MS),
  }
}

const EXPIRED = -1
const OTHER_APP = { GITHUB_APP_ID: '654321' }
const DENIED = { ok: false, failure: GithubFailure.Denied } as const
const UNREACHABLE = { ok: false, failure: GithubFailure.Unreachable } as const
const UNAVAILABLE = { ok: false, failure: GithubFailure.Unavailable } as const

class FakeGithubApi extends GithubApi {
  /** What GitHub was asked, tokens by their name. */
  calls: string[] = []
  exchanged: GithubResult<GithubUserTokens> = { ok: true, value: pair('new') }
  refreshed: GithubResult<GithubUserTokens> = { ok: true, value: pair('refreshed') }
  /** What happens here while GitHub is answering a refresh. */
  duringRefresh: () => Promise<void> = async () => {}
  access: GithubResult<GithubAgentAccess> = {
    ok: true,
    value: { user: OCTO, missingPermissions: ['contents:write'] },
  }
  connection: GithubResult<GithubConnection> = {
    ok: true,
    value: {
      user: OCTO,
      accounts: ['Acme'],
      repositories: [
        {
          installationId: 77,
          repositoryId: 9001,
          owner: 'Acme',
          name: 'Shop',
          private: true,
          defaultBranch: 'main',
        },
      ],
    },
  }
  revoked: GithubResult<unknown> = { ok: true, value: null }
  duringRevocation: () => Promise<void> = async () => {}

  #record(call: string, token: string) {
    this.calls.push(`${call}:${token.replace(MARK, '')}`)
  }

  override async exchangeCodeForTokens(_config: GithubAppConfig, code: string) {
    this.#record('exchange', code)
    return this.exchanged
  }
  override async refreshUserTokens(_config: GithubAppConfig, token: string) {
    this.#record('refresh', token)
    await this.duringRefresh()
    return this.refreshed
  }
  override async readAgentAccess(token: string) {
    this.#record('access', token)
    return this.access
  }
  override async readConnection(token: string) {
    this.#record('read', token)
    return this.connection
  }
  override async revokeAuthorization(_config: GithubAppConfig, token: string) {
    this.#record('revoke-all', token)
    await this.duringRevocation()
    return this.revoked
  }
  override async revokeUserToken(_config: GithubAppConfig, token: string) {
    this.#record('revoke-one', token)
  }
}

let github = new FakeGithubApi()

async function makeUser(
  flags: FeatureFlagKey[] = [FeatureFlagKey.AgentGithub, FeatureFlagKey.AgentTools],
) {
  const user = await User.create({
    email: `gh-agent-${Math.random().toString(36).slice(2)}@example.com`,
    password: PASSWORD,
  })
  for (const flag of flags) await updateFlag(flag, ON, user)
  return user
}

/** A key as an agent's container holds it. */
async function makeAgentKey(user: User) {
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  const token = await User.accessTokens.create(user, ['github'])
  await GithubAgentKey.create({
    tokenId: Number(token.identifier),
    projectId: project.id,
    repositoryId: 9001,
    repositoryOwner: 'Acme',
    repositoryName: 'Shop',
  })
  return Number(token.identifier)
}

const rowOf = (user: User) => GithubUserToken.findBy('userId', user.id)
const usedToken = (user: User) => withUserToken(user, async (token) => token)
const lockKeys = () => redis.keys('*github-user-token*')

const NOT_CONNECTED = { available: true, login: null, missingPermissions: [], problem: null }
/** A connection whose rights GitHub did not tell. */
const unread = (problem: string) => ({
  available: true,
  login: 'octo',
  missingPermissions: null,
  problem,
})

/** The routes that make a connection or use it. */
const CONNECTING = [
  ['post', '/github/agent-connection/start'],
  ['post', '/github/agent-connection'],
  ['get', '/github/agent-connection/repositories'],
] as const
const ROUTES = [
  ...CONNECTING,
  ['get', '/github/agent-connection'],
  ['delete', '/github/agent-connection'],
] as const

function connect(client: ApiClient, user: User, state = createGithubAgentState(user, undefined)) {
  return client
    .post('/github/agent-connection')
    .headers(json)
    .loginAs(user)
    .json({ code: CODE, state })
}

test.group('GitHub for agents', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => withEnv(APP_ENV))
  group.each.setup(() => {
    github = new FakeGithubApi()
    app.container.swap(GithubApi, () => github)
    return () => app.container.restore(GithubApi)
  })

  test('404 on the routes that connect unless both flags are on', async ({ client }) => {
    const user = await makeUser([])
    const off = { ...ON, enabled: false }
    for (const [github, tools] of [
      [off, off],
      [ON, off],
      [off, ON],
    ] as const) {
      await updateFlag(FeatureFlagKey.AgentGithub, github, user)
      await updateFlag(FeatureFlagKey.AgentTools, tools, user)
      for (const [method, path] of CONNECTING) {
        const response = await client[method](path).headers(json).loginAs(user)
        response.assertStatus(404)
      }
    }
  })

  for (const flag of [FeatureFlagKey.AgentGithub, FeatureFlagKey.AgentTools]) {
    test(`shows and ends a stored connection while ${flag} is off`, async ({ client, assert }) => {
      const [user, other] = [await makeUser(), await makeUser()]
      await saveUserTokens(user, OCTO, pair('mine', EXPIRED))
      await saveUserTokens(other, HUBOT, pair('theirs'))
      const [key, otherKey] = [await makeAgentKey(user), await makeAgentKey(other)]
      for (const account of [user, other])
        await updateFlag(flag, { ...ON, enabled: false }, account)

      const shown = await client.get('/github/agent-connection').headers(json).loginAs(user)
      shown.assertStatus(200)
      assert.deepEqual(shown.body(), { ...unread('unavailable'), available: false })
      // Not even a refresh: refused, it would end the connection by itself.
      assert.deepEqual(github.calls, [])

      const gone = await client.delete('/github/agent-connection').headers(json).loginAs(user)
      gone.assertStatus(200)
      assert.deepEqual(gone.body(), { revoked: true })
      assert.deepEqual(github.calls, ['refresh:ghr_mine', 'revoke-all:ghu_refreshed'])
      assert.isNull(await rowOf(user))
      assert.isNull(await ApiToken.find(key))
      assert.isNotNull(await rowOf(other))
      assert.isNotNull(await ApiToken.find(otherKey))

      const none = await client.get('/github/agent-connection').headers(json).loginAs(user)
      none.assertStatus(200)
      assert.deepEqual(none.body(), { ...NOT_CONNECTED, available: false })
    })
  }

  test('takes a session only', async ({ client }) => {
    const user = await makeUser()
    const token = await User.accessTokens.create(user, ['read', 'write'])
    for (const [method, path] of ROUTES) {
      const response = await client[method](path)
        .headers(json)
        .header('authorization', `Bearer ${token.value?.release() ?? ''}`)
      response.assertStatus(401)
    }
  })

  test('503 while nothing can be sealed, but a stored connection is shown and ended', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('old'))
    const restore = withEnv({ NODE_ENV: 'production' })
    try {
      for (const [method, path] of CONNECTING) {
        const response = await client[method](path).headers(json).loginAs(user)
        response.assertStatus(503)
      }
      const shown = await client.get('/github/agent-connection').headers(json).loginAs(user)
      shown.assertStatus(200)
      assert.deepEqual(shown.body(), { ...unread('unavailable'), available: false })
      assert.deepEqual(github.calls, [])
      assert.deepEqual(await usedToken(user), { problem: 'unavailable' })
      const gone = await client.delete('/github/agent-connection').headers(json).loginAs(user)
      gone.assertStatus(200)
      assert.deepEqual(gone.body(), { revoked: false })
      const none = await client.get('/github/agent-connection').headers(json).loginAs(user)
      none.assertStatus(503)
    } finally {
      restore()
    }
    assert.isNull(await rowOf(user))
  }).skip(Boolean(env.get('AGENT_SECRETS_ENCRYPTION_KEYS')), 'this instance has the keys')

  test('says what is there before any connection', async ({ client, assert }) => {
    const user = await makeUser()
    const none = await client.get('/github/agent-connection').headers(json).loginAs(user)
    none.assertStatus(200)
    assert.deepEqual(none.body(), NOT_CONNECTED)
    const nothing = await client.delete('/github/agent-connection').headers(json).loginAs(user)
    assert.deepEqual(nothing.body(), { revoked: true })
    const repositories = await client
      .get('/github/agent-connection/repositories')
      .headers(json)
      .loginAs(user)
    repositories.assertStatus(409)

    const restore = withEnv({ GITHUB_APP_ID: '' })
    const off = await client.get('/github/agent-connection').headers(json).loginAs(user)
    const start = await client
      .post('/github/agent-connection/start')
      .headers(json)
      .loginAs(user)
      .json({ target: 'authorize' })
    restore()
    assert.deepEqual(off.body(), { ...NOT_CONNECTED, available: false })
    start.assertStatus(404)
  })

  // HOST stays as it is: the test client calls the API at that address.
  test('says when the API listens on localhost only, where a container may not reach it', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    const readWith = async (apiUrl: string) => {
      const restore = withEnv({ API_URL: apiUrl })
      try {
        return await client.get('/github/agent-connection').headers(json).loginAs(user)
      } finally {
        restore()
      }
    }
    const local = await readWith('http://localhost:3333')
    local.assertStatus(200)
    const expected = listensOnLocalhostOnly('http://localhost:3333', env.get('HOST'))
    assert.equal(local.body().localhostOnly ?? false, expected)

    const published = await readWith('https://api.uml.example.com')
    published.assertStatus(200)
    assert.notProperty(published.body(), 'localhostOnly')
  })

  test('starts on GitHub with a state that comes back here', async ({ client, assert }) => {
    const user = await makeUser()
    const start = async (body: object) => {
      const response = await client
        .post('/github/agent-connection/start')
        .headers(json)
        .loginAs(user)
        .json(body)
      response.assertStatus(200)
      return new URL((response.body() as { url: string }).url)
    }
    const install = await start({ target: 'install', returnTo: '/settings?tab=agents' })
    assert.equal(install.pathname, '/apps/coreloom-uml-test/installations/new')
    const installState = install.searchParams.get('state') ?? ''
    assert.isTrue(installState.startsWith('agent.'))

    const authorize = await start({ target: 'authorize', state: installState })
    assert.equal(authorize.pathname, '/login/oauth/authorize')
    const response = await connect(client, user, authorize.searchParams.get('state') ?? '')
    response.assertStatus(200)
    assert.equal(response.body().returnTo, '/settings?tab=agents')

    const elsewhere = await connect(client, user, createGithubAgentState(user, '//evil.io'))
    assert.equal(elsewhere.body().returnTo, '/projects')
  })

  test('refuses a state of the other connection, in both directions', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await updateFlag(FeatureFlagKey.CodeMaps, ON, user)
    const codeMaps = createGithubState(user, undefined)
    const agent = createGithubAgentState(user, undefined)
    const others = createGithubAgentState(await makeUser(), undefined)
    // With and without the prefix: it only routes, the purpose is what refuses.
    for (const state of [codeMaps, `agent.${codeMaps}`, agent.slice('agent.'.length), others]) {
      const response = await connect(client, user, state)
      response.assertStatus(422)
    }
    for (const state of [agent, agent.slice('agent.'.length)]) {
      const response = await client
        .post('/github/connection')
        .headers(json)
        .loginAs(user)
        .json({ code: CODE, state })
      response.assertStatus(422)
    }
    assert.deepEqual(github.calls, [])
  })

  test('keeps the authorization sealed, and shows no token anywhere', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    const logs = captureLogs()
    const bodies: unknown[] = []
    let inRedis = ''
    try {
      const connected = await connect(client, user)
      connected.assertStatus(200)
      assert.deepEqual(connected.body(), {
        available: true,
        login: 'octo',
        missingPermissions: ['contents:write'],
        problem: null,
        returnTo: '/projects',
      })
      const shown = await client.get('/github/agent-connection').headers(json).loginAs(user)
      const listed = await client
        .get('/github/agent-connection/repositories')
        .headers(json)
        .loginAs(user)
      assert.deepEqual(listed.body(), { data: [{ id: 9001, owner: 'Acme', name: 'Shop' }] })

      await saveUserTokens(user, OCTO, pair('stale', EXPIRED))
      github.duringRefresh = async () => {
        const keys = await lockKeys()
        assert.lengthOf(keys, 1)
        inRedis = JSON.stringify([keys, await redis.mget(...keys)])
      }
      assert.equal(await usedToken(user), `ghu_refreshed${MARK}`)
      github.revoked = UNREACHABLE
      const gone = await client.delete('/github/agent-connection').headers(json).loginAs(user)
      bodies.push(connected.body(), shown.body(), listed.body(), gone.body())
      await saveUserTokens(user, OCTO, pair('kept'))
    } finally {
      logs.restore()
    }
    assert.notInclude(JSON.stringify(bodies), MARK)
    assert.notInclude(inRedis, MARK)
    assert.lengthOf(await lockKeys(), 0)
    assert.isNotNull(await rowOf(user))
    assert.notInclude(await dumpDatabase(), MARK)
    const logged = logs.lines.join('\n')
    assert.notInclude(logged, MARK)
    assert.notInclude(logged, CODE)
    assert.notInclude(logged, APP_ENV.GITHUB_APP_CLIENT_SECRET)
  })

  test('says why GitHub refused, and keeps nothing', async ({ client, assert }) => {
    const user = await makeUser()
    github.exchanged = DENIED
    ;(await connect(client, user)).assertStatus(422)
    github.exchanged = { ok: true, value: pair('new') }
    github.access = UNREACHABLE
    ;(await connect(client, user)).assertStatus(502)
    // This token only: the account may have a connection that still works.
    assert.deepEqual(github.calls.slice(-2), ['access:ghu_new', 'revoke-one:ghu_new'])
    assert.isNull(await rowOf(user))
  })

  test('a sealed row copied to another account does not open', async ({ assert }) => {
    const [user, thief] = [await makeUser(), await makeUser()]
    await saveUserTokens(user, OCTO, pair('mine'))
    await saveUserTokens(thief, HUBOT, pair('theirs'))
    const { sealedTokens } = await GithubUserToken.findByOrFail('userId', user.id)
    await GithubUserToken.query().where('userId', thief.id).update({ sealedTokens })
    assert.deepEqual(await usedToken(thief), { problem: 'reconnect' })
    assert.equal(await usedToken(user), `ghu_mine${MARK}`)
    assert.deepEqual(github.calls, [])
  })

  test('refreshes 5 minutes before the end, and not sooner', async ({ assert }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('old', 6 / 60))
    assert.equal(await usedToken(user), `ghu_old${MARK}`)
    await saveUserTokens(user, OCTO, pair('old', 4 / 60))
    assert.equal(await usedToken(user), `ghu_refreshed${MARK}`)
    assert.equal(await usedToken(user), `ghu_refreshed${MARK}`)
    assert.deepEqual(github.calls, ['refresh:ghr_old'])
  })

  test('two calls at once on an expired token refresh once', async ({ assert }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('old', EXPIRED))
    github.duringRefresh = () => new Promise((resolve) => setTimeout(resolve, 150))
    const tokens = await Promise.all([usedToken(user), usedToken(user)])
    assert.deepEqual(tokens, [`ghu_refreshed${MARK}`, `ghu_refreshed${MARK}`])
    assert.deepEqual(github.calls, ['refresh:ghr_old'])
  })

  test('a refresh finishing after Disconnect leaves no row and revokes its token', async ({
    assert,
  }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('old', EXPIRED))
    github.duringRefresh = async () => {
      github.duringRefresh = async () => {}
      // The refresh token was just spent: Disconnect cannot revoke by itself.
      const answer = github.refreshed
      github.refreshed = DENIED
      await forgetUserTokens(user)
      github.refreshed = answer
    }
    assert.deepEqual(await usedToken(user), { problem: 'not_connected' })
    assert.isNull(await rowOf(user))
    assert.equal(github.calls.at(-1), 'revoke-all:ghu_refreshed')
  })

  test('a refresh finishing after a new connection never overwrites it', async ({ assert }) => {
    for (const account of [OCTO, HUBOT]) {
      const user = await makeUser()
      await saveUserTokens(user, OCTO, pair('old', EXPIRED))
      github.duringRefresh = async () => {
        github.duringRefresh = async () => {}
        await saveUserTokens(user, account, pair('again'))
      }
      assert.equal(await usedToken(user), `ghu_again${MARK}`)
      assert.equal((await rowOf(user))?.githubUserId, account.id)
      // Ending the whole authorization of the same account would end the new connection too.
      assert.include(
        github.calls,
        account === OCTO ? 'revoke-one:ghu_refreshed' : 'revoke-all:ghu_refreshed',
      )
      assert.equal(
        github.calls.some((call) => call.startsWith('revoke-all')),
        account !== OCTO,
      )
      github.calls = []
    }
  })

  test('a refused refresh forgets the connection and asks to connect again', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('old', EXPIRED))
    const key = await makeAgentKey(user)
    github.refreshed = DENIED
    assert.deepEqual(await usedToken(user), { problem: 'reconnect' })
    assert.isNull(await rowOf(user))
    assert.isNull(await ApiToken.find(key))
    const shown = await client.get('/github/agent-connection').headers(json).loginAs(user)
    assert.deepEqual(shown.body(), NOT_CONNECTED)
  })

  test('keeps the connection when GitHub is down or refuses the App', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('old', EXPIRED))
    for (const answer of [UNREACHABLE, UNAVAILABLE]) {
      github.refreshed = answer
      assert.deepEqual(await usedToken(user), { problem: answer.failure })
      const shown = await client.get('/github/agent-connection').headers(json).loginAs(user)
      shown.assertStatus(200)
      assert.deepEqual(shown.body(), unread(answer.failure))
      assert.isNotNull(await rowOf(user))
    }
  })

  test('describes the connection when its rights cannot be read', async ({ client, assert }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('old'))
    const show = async () => {
      const response = await client.get('/github/agent-connection').headers(json).loginAs(user)
      response.assertStatus(200)
      return response.body()
    }
    assert.deepEqual(await show(), {
      available: true,
      login: 'octo',
      missingPermissions: ['contents:write'],
      problem: null,
    })
    github.access = DENIED
    assert.deepEqual(await show(), unread('refused'))
    github.access = UNREACHABLE
    assert.deepEqual(await show(), unread('unreachable'))

    const restore = withEnv({ GITHUB_APP_ID: '' })
    const off = await show()
    restore()
    assert.deepEqual(off, { ...unread('unavailable'), available: false })

    await GithubUserToken.query().where('userId', user.id).update({ sealedTokens: 'unreadable' })
    assert.deepEqual(await show(), unread('refused'))
    assert.isNotNull(await rowOf(user))
  })

  test('a refusal of any other call keeps the connection', async ({ client, assert }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('old'))
    github.connection = DENIED
    const listed = await client
      .get('/github/agent-connection/repositories')
      .headers(json)
      .loginAs(user)
    listed.assertStatus(422)
    assert.isNotNull(await rowOf(user))
  })

  test('disconnecting ends the authorization, the row and the agents keys', async ({
    client,
    assert,
  }) => {
    const [user, other] = [await makeUser(), await makeUser()]
    await saveUserTokens(user, OCTO, pair('mine'))
    await saveUserTokens(other, HUBOT, pair('theirs'))
    const [key, otherKey] = [await makeAgentKey(user), await makeAgentKey(other)]
    const ordinary = Number((await User.accessTokens.create(user, ['read'])).identifier)

    const response = await client.delete('/github/agent-connection').headers(json).loginAs(user)
    response.assertStatus(200)
    assert.deepEqual(response.body(), { revoked: true })
    assert.deepEqual(github.calls, ['revoke-all:ghu_mine'])
    assert.isNull(await rowOf(user))
    assert.isNull(await ApiToken.find(key))
    assert.isNull(await GithubAgentKey.findBy('tokenId', key))
    assert.isNotNull(await ApiToken.find(ordinary))
    assert.isNotNull(await rowOf(other))
    assert.isNotNull(await ApiToken.find(otherKey))
  })

  test('disconnecting with an expired token refreshes it to revoke', async ({ assert }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('old', EXPIRED))
    assert.isTrue(await forgetUserTokens(user))
    assert.deepEqual(github.calls, ['refresh:ghr_old', 'revoke-all:ghu_refreshed'])
  })

  test('disconnecting near the end revokes with the current token when the refresh fails', async ({
    assert,
  }) => {
    const user = await makeUser()
    github.refreshed = UNREACHABLE
    await saveUserTokens(user, OCTO, pair('old', 4 / 60))
    assert.isTrue(await forgetUserTokens(user))
    assert.deepEqual(github.calls, ['refresh:ghr_old', 'revoke-all:ghu_old'])

    github.calls = []
    await saveUserTokens(user, OCTO, pair('old', EXPIRED))
    assert.isFalse(await forgetUserTokens(user))
    assert.deepEqual(github.calls, ['refresh:ghr_old'])
  })

  test('disconnecting while GitHub is down still forgets, and logs it by ids', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('old'))
    github.revoked = UNREACHABLE
    const logs = captureLogs()
    const response = await client
      .delete('/github/agent-connection')
      .headers(json)
      .loginAs(user)
      .finally(() => logs.restore())
    response.assertStatus(200)
    assert.deepEqual(response.body(), { revoked: false })
    assert.isNull(await rowOf(user))
    const line = logs.lines.find((entry) => entry.includes('not revoked')) ?? '[]'
    assert.deepEqual(JSON.parse(line)[0], {
      userId: user.id,
      githubUserId: OCTO.id,
      failure: 'unreachable',
    })
  })

  test('deleting the account ends the authorization', async ({ client, assert }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('old'))
    const key = await makeAgentKey(user)
    const response = await client
      .delete('/account')
      .headers(json)
      .loginAs(user)
      .json({ password: PASSWORD })
    response.assertStatus(204)
    assert.isNull(await rowOf(user))
    assert.isNull(await ApiToken.find(key))
    assert.deepEqual(github.calls, ['revoke-all:ghu_old'])
  })

  test('the account is deleted and cleaned up before GitHub is asked, even if that throws', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('old'))
    const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
    const storageKey = `code-maps/${String(project.id)}/left.json.gz`
    await drive.use().put(storageKey, 'map')
    await CodeMap.create({
      projectId: project.id,
      userId: user.id,
      source: 'upload',
      extractor: 'graphify',
      extractorVersion: '0.9.108',
      status: 'ready',
      nodeCount: 0,
      edgeCount: 0,
      storageKey,
    })
    let cleaned = false
    github.duringRevocation = async () => {
      cleaned = !(await drive.use().exists(storageKey))
      throw new Error(`boom ${MARK}`)
    }
    const logs = captureLogs()
    const response = await client
      .delete('/account')
      .headers(json)
      .loginAs(user)
      .json({ password: PASSWORD })
      .finally(() => logs.restore())
    response.assertStatus(204)
    assert.isTrue(cleaned)
    assert.isNull(await User.find(user.id))
    assert.include(logs.lines.join('\n'), 'not revoked')
    assert.notInclude(logs.lines.join('\n'), MARK)
  })

  test('a revocation made on GitHub forgets the connection', async ({ client, assert }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('old'))
    const key = await makeAgentKey(user)
    const payload = { action: 'revoked', sender: { id: OCTO.id } }
    const signature = createHmac('sha256', WEBHOOK_SECRET)
      .update(JSON.stringify(payload))
      .digest('hex')
    const response = await client
      .post('/github/webhook')
      .header('content-type', 'application/json')
      .header('x-github-event', 'github_app_authorization')
      .header('x-hub-signature-256', `sha256=${signature}`)
      .json(payload)
    response.assertStatus(202)
    assert.isNull(await rowOf(user))
    assert.isNull(await ApiToken.find(key))
    assert.deepEqual(github.calls, [])
  })

  test('another GitHub account replaces the first, its authorization and its keys', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('first'))
    const key = await makeAgentKey(user)
    github.access = { ok: true, value: { user: HUBOT, missingPermissions: [] } }
    const response = await connect(client, user)
    assert.equal(response.body().login, 'hubot')
    assert.lengthOf(await db.from('github_user_tokens').where('user_id', user.id), 1)
    assert.equal((await rowOf(user))?.githubUserId, HUBOT.id)
    assert.isNull(await ApiToken.find(key))
    assert.equal(github.calls.at(-1), 'revoke-all:ghu_first')
    assert.equal(await usedToken(user), `ghu_new${MARK}`)
  })

  test('a new connection stands when ending the first one throws', async ({ client, assert }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('first'))
    github.access = { ok: true, value: { user: HUBOT, missingPermissions: [] } }
    github.duringRevocation = async () => {
      throw new Error('boom')
    }
    const response = await connect(client, user)
    response.assertStatus(200)
    assert.equal(await usedToken(user), `ghu_new${MARK}`)
    assert.notInclude(github.calls, 'revoke-one:ghu_new')
  })

  test('the same GitHub account connected again keeps its keys', async ({ client, assert }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('first'))
    const key = await makeAgentKey(user)
    ;(await connect(client, user)).assertStatus(200)
    assert.isNotNull(await ApiToken.find(key))
    assert.equal(await usedToken(user), `ghu_new${MARK}`)
    assert.isFalse(github.calls.some((call) => call.startsWith('revoke')))
  })

  test('an authorization of another App reads as not connected and never reaches GitHub', async ({
    client,
    assert,
  }) => {
    for (const hours of [8, EXPIRED]) {
      const user = await makeUser()
      await saveUserTokens(user, OCTO, pair('former', hours))
      const restore = withEnv(OTHER_APP)
      try {
        assert.deepEqual(await usedToken(user), { problem: 'not_connected' })
        const shown = await client.get('/github/agent-connection').headers(json).loginAs(user)
        shown.assertStatus(200)
        assert.deepEqual(shown.body(), NOT_CONNECTED)
      } finally {
        restore()
      }
      assert.deepEqual(github.calls, [])
      // Kept: it works again when its App comes back.
      assert.isNotNull(await rowOf(user))
    }
  })

  test('disconnecting ends an authorization of another App here, and logs what is left', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('former', EXPIRED))
    const key = await makeAgentKey(user)
    const restore = withEnv(OTHER_APP)
    const logs = captureLogs()
    const gone = await client
      .delete('/github/agent-connection')
      .headers(json)
      .loginAs(user)
      .finally(() => {
        logs.restore()
        restore()
      })
    gone.assertStatus(200)
    assert.deepEqual(gone.body(), { revoked: false })
    assert.deepEqual(github.calls, [])
    assert.isNull(await rowOf(user))
    assert.isNull(await ApiToken.find(key))
    const line = logs.lines.find((entry) => entry.includes('not revoked')) ?? '[]'
    assert.deepEqual(JSON.parse(line)[0], {
      userId: user.id,
      githubUserId: OCTO.id,
      failure: 'unavailable',
    })
    assert.notInclude(logs.lines.join('\n'), MARK)
  })

  test('deleting the account never sends GitHub an authorization of another App', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('former'))
    const restore = withEnv(OTHER_APP)
    const response = await client
      .delete('/account')
      .headers(json)
      .loginAs(user)
      .json({ password: PASSWORD })
      .finally(restore)
    response.assertStatus(204)
    assert.isNull(await rowOf(user))
    assert.deepEqual(github.calls, [])
  })

  test('the same GitHub account connected through another App drops the former keys', async ({
    client,
    assert,
  }) => {
    const [user, other] = [await makeUser(), await makeUser()]
    await saveUserTokens(user, OCTO, pair('former'))
    await saveUserTokens(other, HUBOT, pair('theirs'))
    const [key, otherKey] = [await makeAgentKey(user), await makeAgentKey(other)]
    const former = await rowOf(user)
    const restore = withEnv(OTHER_APP)
    try {
      ;(await connect(client, user)).assertStatus(200)
      assert.equal(await usedToken(user), `ghu_new${MARK}`)
    } finally {
      restore()
    }
    const current = await rowOf(user)
    assert.notEqual(current?.id, former?.id)
    assert.equal(current?.appId, Number(OTHER_APP.GITHUB_APP_ID))
    assert.isNull(await ApiToken.find(key))
    assert.isFalse(github.calls.some((call) => call.startsWith('revoke')))
    assert.isNotNull(await rowOf(other))
    assert.isNotNull(await ApiToken.find(otherKey))
  })

  test('an authorization that names no App still works, and names it once written', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await saveUserTokens(user, OCTO, pair('first'))
    const key = await makeAgentKey(user)
    const forgetApp = () => GithubUserToken.query().where('userId', user.id).update({ appId: null })
    for (const write of ['refresh', 'connection'] as const) {
      await saveUserTokens(user, OCTO, pair('old', write === 'refresh' ? EXPIRED : 8))
      await forgetApp()
      if (write === 'connection') {
        assert.equal(await usedToken(user), `ghu_old${MARK}`)
        ;(await connect(client, user)).assertStatus(200)
      } else {
        assert.equal(await usedToken(user), `ghu_refreshed${MARK}`)
      }
      assert.equal((await rowOf(user))?.appId, Number(APP_ENV.GITHUB_APP_ID))
      assert.isNotNull(await ApiToken.find(key))
    }
  })
})
