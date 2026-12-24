import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import redis from '@adonisjs/redis/services/main'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import ApiToken from '#app/api-tokens/models/api-token'
import { answerCliLogin, collectCliLogin, startCliLogin } from '#app/cli-logins/services/cli-logins'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { GithubFailure } from '#app/github/constants/github'
import GithubAgentKey from '#app/github/models/github-agent-key'
import GithubUserToken from '#app/github/models/github-user-token'
import GithubApi, {
  type GithubConnection,
  type GithubResult,
} from '#app/github/services/github-api'
import { forgetUserTokens } from '#app/github/services/github-user-token'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { saveUserTokens } from '#tests/helpers/github-user-tokens'
import { captureLogs, dumpDatabase } from '#tests/helpers/leaks'

/**
 * `coreloom-uml login --github`: a key that only fetches GitHub tokens, for the one project and
 * repository its owner picks. GitHub is never called: `GithubApi` is swapped for a fake.
 */

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { ...ON, enabled: false }
const BOTH = [FeatureFlagKey.AgentGithub, FeatureFlagKey.AgentTools]
const HOUR_MS = 3_600_000
const OCTO = { id: 501, login: 'octo' }
const HUBOT = { id: 502, login: 'hubot' }
const REPOSITORY = { id: 9001, owner: 'Acme', name: 'Shop' }
const PICK = { repositoryId: 9001, gitName: 'Ada Lovelace', gitEmail: 'ada@commits.example' }
const NOWHERE = 2_000_000_000

const tokens = () => ({
  accessToken: 'ghu_cliLogin',
  expiresAt: new Date(Date.now() + 8 * HOUR_MS),
  refreshToken: 'ghr_cliLogin',
  refreshExpiresAt: new Date(Date.now() + 4000 * HOUR_MS),
})

class FakeGithubApi extends GithubApi {
  connection: GithubResult<GithubConnection> = {
    ok: true,
    value: {
      user: OCTO,
      accounts: ['Acme'],
      repositories: [
        {
          installationId: 77,
          repositoryId: REPOSITORY.id,
          owner: REPOSITORY.owner,
          name: REPOSITORY.name,
          private: true,
          defaultBranch: 'main',
        },
      ],
    },
  }
  /** What happens here while GitHub is answering. */
  duringRead: () => Promise<void> = async () => {}

  override async readConnection() {
    await this.duringRead()
    return this.connection
  }
  override async revokeAuthorization() {
    return { ok: true, value: null } as const
  }
}

let github = new FakeGithubApi()

function swapGithub() {
  github = new FakeGithubApi()
  app.container.swap(GithubApi, () => github)
  return () => app.container.restore(GithubApi)
}

async function makeOwner() {
  const user = await User.create({
    email: `cli-github-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  const project = await Project.create({ userId: user.id, name: 'Storefront', description: null })
  await saveUserTokens(user, OCTO, tokens())
  return { user, project }
}

async function setup(flags: FeatureFlagKey[] = BOTH) {
  const owner = await makeOwner()
  for (const flag of flags) await updateFlag(flag, ON, owner.user)
  return owner
}

async function start(client: Client, projectId: number) {
  const response = await client
    .post('/cli/logins')
    .headers(json)
    .json({ client: 'laptop', github: { projectId } })
  response.assertStatus(201)
  return response.body() as { deviceCode: string; userCode: string }
}

function answer(client: Client, user: User, userCode: string, body: object) {
  return client.put(`/cli/logins/${userCode}`).headers(json).loginAs(user).json(body)
}

function show(client: Client, user: User, userCode: string) {
  return client.get(`/cli/logins/${userCode}`).headers(json).loginAs(user)
}

function collect(client: Client, deviceCode: string) {
  return client.post('/cli/logins/collect').headers(json).json({ deviceCode })
}

/** The whole sign-in: the key's secret. */
async function signIn(client: Client, user: User, project: Project) {
  const login = await start(client, project.id)
  const approved = await answer(client, user, login.userCode, { approved: true, github: PICK })
  approved.assertStatus(200)
  const collected = await collect(client, login.deviceCode)
  collected.assertStatus(200)
  return collected.body() as { status: string; secret: string; abilities: string[]; git: object }
}

const keysOf = (user: User) => ApiToken.query().where('userId', user.id)

test.group('CLI browser login - GitHub', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => swapGithub())

  test('gives a key for one project and one repository, and the commit identity', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const login = await start(client, project.id)
    const shown = await show(client, user, login.userCode)
    shown.assertStatus(200)
    assert.deepEqual(shown.body().github, { project: { id: project.id, name: 'Storefront' } })

    const approved = await answer(client, user, login.userCode, { approved: true, github: PICK })
    approved.assertStatus(200)
    assert.lengthOf(await keysOf(user), 0)

    const collected = await collect(client, login.deviceCode)
    collected.assertStatus(200)
    assert.deepEqual(collected.body().abilities, ['github'])
    assert.deepEqual(collected.body().git, { name: PICK.gitName, email: PICK.gitEmail })

    const key = await keysOf(user).firstOrFail()
    assert.deepEqual(key.abilities, ['github'])
    assert.closeTo(key.expiresAt?.diffNow('days').days ?? 0, 90, 0.01)
    const bound = await GithubAgentKey.findByOrFail('tokenId', key.id)
    assert.containsSubset(bound.toJSON(), {
      projectId: project.id,
      repositoryId: REPOSITORY.id,
      repositoryOwner: 'Acme',
      repositoryName: 'Shop',
    })
    ;(await collect(client, login.deviceCode)).assertBodyContains({ status: 'expired' })
  })

  test('the key opens no other route', async ({ client }) => {
    const { user, project } = await setup()
    await updateFlag(FeatureFlagKey.McpServer, ON, user)
    const { secret } = await signIn(client, user, project)
    const headers = { ...json, authorization: `Bearer ${secret}` }
    ;(await client.get('/projects').headers(headers)).assertStatus(403)
    ;(await client.post('/projects').headers(headers).json({ name: 'x' })).assertStatus(403)
    ;(
      await client
        .post('/mcp')
        .headers({ ...headers, accept: 'application/json, text/event-stream' })
        .json({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    ).assertStatus(403)
    ;(
      await client.get('/agent-configs/1/generations/1/tools/github/launch').headers(headers)
    ).assertStatus(403)
    ;(await client.get('/account/api-tokens').headers(headers)).assertStatus(401)
    ;(await client.get('/github/agent-connection').headers(headers)).assertStatus(401)
  })

  test('the owner sees the key with its project and repository, and revokes it', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const { secret } = await signIn(client, user, project)
    const list = await client.get('/account/api-tokens').headers(json).loginAs(user)
    list.assertStatus(200)
    const [token] = list.body().data
    assert.deepEqual(token.abilities, ['github'])
    assert.deepEqual(token.github, {
      project: { id: project.id, name: 'Storefront' },
      repository: { owner: 'Acme', name: 'Shop' },
    })

    const revoked = await client
      .delete(`/account/api-tokens/${token.id}`)
      .headers(json)
      .loginAs(user)
    revoked.assertStatus(204)
    assert.isNull(await GithubAgentKey.findBy('tokenId', token.id))
    const after = await client
      .get('/projects')
      .headers({ ...json, authorization: `Bearer ${secret}` })
    after.assertStatus(401)
  })

  test('deleting the project deletes its keys, and no other', async ({ client, assert }) => {
    const { user, project } = await setup()
    const other = await Project.create({ userId: user.id, name: 'Other', description: null })
    await signIn(client, user, project)
    await signIn(client, user, other)
    await User.accessTokens.create(user, ['read'])

    const deleted = await client.delete(`/projects/${project.id}`).headers(json).loginAs(user)
    deleted.assertStatus(204)
    const left = await keysOf(user).orderBy('id')
    assert.deepEqual(
      left.map((key) => key.abilities),
      [['github'], ['read']],
    )
    assert.equal((await GithubAgentKey.findByOrFail('tokenId', left[0]?.id)).projectId, other.id)
  })

  test("the same 404 for someone else's project and for none, and its name stays theirs", async ({
    client,
    assert,
  }) => {
    const { project } = await setup()
    const { user } = await setup()
    const answers = []
    for (const projectId of [project.id, NOWHERE]) {
      const login = await start(client, projectId)
      const shown = await show(client, user, login.userCode)
      shown.assertStatus(200)
      assert.deepEqual(shown.body().github, { project: null })
      const approved = await answer(client, user, login.userCode, { approved: true, github: PICK })
      approved.assertStatus(404)
      answers.push(approved.body())
      ;(await collect(client, login.deviceCode)).assertBodyContains({ status: 'pending' })
    }
    assert.deepEqual(answers[0], answers[1])
  })

  test('404 while either flag is off, but the owner can still deny', async ({ client }) => {
    const { user, project } = await setup([])
    const login = await start(client, project.id)
    for (const [agentGithub, agentTools] of [
      [OFF, OFF],
      [ON, OFF],
      [OFF, ON],
    ] as const) {
      await updateFlag(FeatureFlagKey.AgentGithub, agentGithub, user)
      await updateFlag(FeatureFlagKey.AgentTools, agentTools, user)
      ;(await show(client, user, login.userCode)).assertStatus(404)
      ;(await answer(client, user, login.userCode, { approved: true, github: PICK })).assertStatus(
        404,
      )
    }
    ;(await answer(client, user, login.userCode, { approved: false })).assertStatus(200)
    ;(await collect(client, login.deviceCode)).assertBodyContains({ status: 'denied' })
  })

  test('refuses a repository the connection does not reach, and stores what GitHub names it', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const login = await start(client, project.id)
    const elsewhere = await answer(client, user, login.userCode, {
      approved: true,
      github: { ...PICK, repositoryId: 9002, owner: 'Acme', name: 'Shop' },
    })
    elsewhere.assertStatus(422)
    ;(await collect(client, login.deviceCode)).assertBodyContains({ status: 'pending' })

    const named = { ...PICK, owner: 'evil', name: 'evil' }
    ;(await answer(client, user, login.userCode, { approved: true, github: named })).assertStatus(
      200,
    )
    await collect(client, login.deviceCode)
    const bound = await GithubAgentKey.findByOrFail('projectId', project.id)
    assert.equal(`${bound.repositoryOwner}/${bound.repositoryName}`, 'Acme/Shop')
  })

  test('says why when GitHub gives no list', async ({ client }) => {
    const { user, project } = await setup()
    const login = await start(client, project.id)
    const approve = () => answer(client, user, login.userCode, { approved: true, github: PICK })
    github.connection = { ok: false, failure: GithubFailure.Unreachable }
    ;(await approve()).assertStatus(502)
    github.connection = { ok: false, failure: GithubFailure.Denied }
    ;(await approve()).assertStatus(422)
    await forgetUserTokens(user)
    ;(await approve()).assertStatus(409)
  })

  test('refuses a commit identity with a line break or a control character, or too long', async ({
    client,
  }) => {
    const { user, project } = await setup()
    const login = await start(client, project.id)
    for (const wrong of [
      { gitName: 'Ada\n[core]' },
      { gitName: 'Ada\u2028Lovelace' },
      { gitName: 'Ada\u001b[31m' },
      { gitName: ' ' },
      { gitName: 'a'.repeat(256) },
      { gitEmail: 'ada@example.com\nx: y' },
      { gitEmail: 'not an address' },
      { gitEmail: `${'a'.repeat(250)}@example.com` },
      { repositoryId: 'Acme/Shop' },
    ]) {
      const response = await answer(client, user, login.userCode, {
        approved: true,
        github: { ...PICK, ...wrong },
      })
      response.assertStatus(422)
    }
    ;(await collect(client, login.deviceCode)).assertBodyContains({ status: 'pending' })
  })

  test('is answered as what it is: neither login is approved as the other', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const forGithub = await start(client, project.id)
    for (const body of [
      { approved: true },
      { approved: true, write: true },
      { approved: true, write: true, github: PICK },
    ]) {
      ;(await answer(client, user, forGithub.userCode, body)).assertStatus(422)
    }
    const response = await client.post('/cli/logins').headers(json).json({ client: 'laptop' })
    const ordinary = response.body() as { deviceCode: string; userCode: string }
    assert.isNull((await show(client, user, ordinary.userCode)).body().github)
    ;(await answer(client, user, ordinary.userCode, { approved: true, github: PICK })).assertStatus(
      422,
    )
    ;(await answer(client, user, ordinary.userCode, { approved: true })).assertStatus(200)
    const collected = await collect(client, ordinary.deviceCode)
    assert.sameMembers(Object.keys(collected.body()), ['status', 'secret', 'abilities'])
    assert.deepEqual(collected.body().abilities, ['read'])
  })

  test('refuses a project id that is none', async ({ client }) => {
    for (const projectId of [0, -1, 1.5, 'x', 2 ** 31, null]) {
      const response = await client
        .post('/cli/logins')
        .headers(json)
        .json({ client: 'laptop', github: { projectId } })
      response.assertStatus(422)
    }
  })

  test('gives no key once the connection or the project it was approved with is gone', async ({
    client,
    assert,
  }) => {
    for (const change of [
      (user: User) => forgetUserTokens(user),
      // The same GitHub account connected again is another connection, approved by no one.
      async (user: User) => {
        await forgetUserTokens(user)
        await saveUserTokens(user, OCTO, tokens())
      },
      (user: User) => saveUserTokens(user, HUBOT, tokens()),
      (_user: User, project: Project) => project.delete(),
    ]) {
      const { user, project } = await setup()
      const login = await start(client, project.id)
      ;(await answer(client, user, login.userCode, { approved: true, github: PICK })).assertStatus(
        200,
      )
      await change(user, project)
      const collected = await collect(client, login.deviceCode)
      assert.deepEqual(collected.body(), { status: 'expired' })
      assert.lengthOf(await keysOf(user), 0)
    }
  })

  test('a connection replaced while GitHub lists the repositories gives no key', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const login = await start(client, project.id)
    github.duringRead = () => saveUserTokens(user, HUBOT, tokens())
    ;(await answer(client, user, login.userCode, { approved: true, github: PICK })).assertStatus(
      200,
    )
    const collected = await collect(client, login.deviceCode)
    assert.deepEqual(collected.body(), { status: 'expired' })
    assert.lengthOf(await keysOf(user), 0)
  })

  test('the commit identity is kept nowhere once collected, and no token ever is', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const logs = captureLogs()
    let secret = ''
    try {
      const login = await start(client, project.id)
      await answer(client, user, login.userCode, { approved: true, github: PICK })
      const waiting = (await redis.get(`cli-login:code:${login.userCode}`)) ?? ''
      assert.include(waiting, PICK.gitEmail)
      assert.notInclude(waiting, 'ghu_')
      secret = (await collect(client, login.deviceCode)).body().secret
      assert.isNull(await redis.get(`cli-login:code:${login.userCode}`))
    } finally {
      logs.restore()
    }
    const kept = logs.lines.join('\n') + (await dumpDatabase())
    assert.notInclude(kept, PICK.gitEmail)
    assert.notInclude(kept, secret)
    assert.notInclude(kept, 'ghu_cliLogin')
  })
})

/** Real connections, each its own transaction: nothing rolls back, so the accounts are deleted. */
test.group('CLI browser login - GitHub, at the same time', (group) => {
  group.each.setup(() => swapGithub())

  test('a disconnection running with the collection leaves no key: {$self} first')
    .with(['collection', 'disconnection'] as const)
    .run(async ({ assert }, first) => {
      const { user, project } = await makeOwner()
      try {
        const connection = await GithubUserToken.findByOrFail('userId', user.id)
        const { deviceCode, userCode } = await startCliLogin('laptop', { projectId: project.id })
        await answerCliLogin(userCode, {
          approved: true,
          user,
          grant: {
            kind: 'github',
            projectId: project.id,
            connectionId: connection.id,
            repository: REPOSITORY,
            git: { name: PICK.gitName, email: PICK.gitEmail },
          },
        })

        // Both wait for the account, held here, and get it in the order they asked.
        const gate = await db.transaction()
        await gate.from('users').where('id', user.id).forUpdate()
        const waiting = async (count: number) => {
          for (let tries = 0; tries < 100; tries += 1) {
            const { rows } = await db.rawQuery(
              `select count(*)::int as total from pg_stat_activity
               where datname = current_database() and wait_event_type = 'Lock'`,
            )
            if (rows[0].total >= count) return
            await new Promise((resolve) => setTimeout(resolve, 20))
          }
          throw new Error('Nothing waited for the account: the lock is not taken')
        }
        const collecting = () => collectCliLogin(deviceCode)
        const disconnecting = () => forgetUserTokens(user)
        let collected: ReturnType<typeof collecting>
        let disconnected: ReturnType<typeof disconnecting>
        try {
          if (first === 'collection') {
            collected = collecting()
            await waiting(1)
            disconnected = disconnecting()
          } else {
            disconnected = disconnecting()
            await waiting(1)
            collected = collecting()
          }
          await waiting(2)
        } finally {
          await gate.commit()
        }
        await disconnected
        assert.equal((await collected).status, first === 'collection' ? 'approved' : 'expired')
        assert.lengthOf(await keysOf(user), 0)
        assert.isNull(await GithubAgentKey.findBy('projectId', project.id))
      } finally {
        await user.delete()
      }
    })
})
