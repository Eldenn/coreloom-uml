import testUtils from '@adonisjs/core/services/test_utils'
import redis from '@adonisjs/redis/services/main'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { API_TOKENS_PER_USER_MAX } from '#app/api-tokens/constants/api-token'
import ApiToken from '#app/api-tokens/models/api-token'
import User from '#app/users/models/user'

const json = { accept: 'application/json' }

function makeUser() {
  return User.create({
    email: `cli-login-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
}

async function start(client: TestContext['client']) {
  const response = await client.post('/cli/logins').headers(json).json({ client: 'laptop' })
  response.assertStatus(201)
  return response.body() as {
    deviceCode: string
    userCode: string
    verificationUrl: string
    interval: number
  }
}

function collect(client: TestContext['client'], deviceCode: string) {
  return client.post('/cli/logins/collect').headers(json).json({ deviceCode })
}

test.group('CLI browser login', (group) => {
  group.each.setup(() => testUtils.db().withGlobalTransaction())

  test('the owner approves on the page, the CLI collects a read key once', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    const login = await start(client)
    assert.match(login.userCode, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
    assert.isTrue(login.verificationUrl.endsWith(`/cli/login?code=${login.userCode}`))

    const waiting = await collect(client, login.deviceCode)
    waiting.assertBodyContains({ status: 'pending' })

    const shown = await client.get(`/cli/logins/${login.userCode}`).headers(json).loginAs(user)
    shown.assertStatus(200)
    shown.assertBodyContains({ userCode: login.userCode, client: 'laptop', status: 'pending' })
    assert.notProperty(shown.body(), 'deviceCode')

    const answered = await client
      .put(`/cli/logins/${login.userCode}`)
      .headers(json)
      .loginAs(user)
      .json({ approved: true })
    answered.assertBodyContains({ status: 'approved' })

    const collected = await collect(client, login.deviceCode)
    collected.assertStatus(200)
    const { secret, abilities } = collected.body()
    assert.deepEqual(abilities, ['read'])
    const agentConfigs = await client
      .get('/agent-configs')
      .headers({ ...json, authorization: `Bearer ${secret}` })
    agentConfigs.assertStatus(200)
    const token = await ApiToken.query().where('userId', user.id).firstOrFail()
    assert.equal(token.name, 'CLI on laptop')
    assert.isNotNull(token.expiresAt)

    // Collected once: the login is gone.
    ;(await collect(client, login.deviceCode)).assertBodyContains({ status: 'expired' })
    ;(await client.get(`/cli/logins/${login.userCode}`).headers(json).loginAs(user)).assertStatus(
      404,
    )
  })

  test('write is given when the owner ticks it, never secrets', async ({ client, assert }) => {
    const user = await makeUser()
    const login = await start(client)
    await client
      .put(`/cli/logins/${login.userCode}`)
      .headers(json)
      .loginAs(user)
      .json({ approved: true, write: true })
    const collected = await collect(client, login.deviceCode)
    assert.deepEqual(collected.body().abilities, ['read', 'write'])
  })

  test('a denied login gives no key, and is answered once', async ({ client, assert }) => {
    const user = await makeUser()
    const login = await start(client)
    const path = `/cli/logins/${login.userCode}`
    ;(await client.put(path).headers(json).loginAs(user).json({ approved: false })).assertStatus(
      200,
    )
    ;(await client.put(path).headers(json).loginAs(user).json({ approved: true })).assertStatus(409)

    const collected = await collect(client, login.deviceCode)
    collected.assertBodyContains({ status: 'denied' })
    assert.notProperty(collected.body(), 'secret')
    assert.lengthOf(await ApiToken.query().where('userId', user.id), 0)
  })

  test('only the session answers, and an unknown code or device is no login', async ({
    client,
  }) => {
    const login = await start(client)
    ;(await client.get(`/cli/logins/${login.userCode}`).headers(json)).assertStatus(401)
    ;(
      await client.put(`/cli/logins/${login.userCode}`).headers(json).json({ approved: true })
    ).assertStatus(401)

    const user = await makeUser()
    ;(await client.get('/cli/logins/AAAA-AAAA').headers(json).loginAs(user)).assertStatus(404)
    ;(await client.get('/cli/logins/nope').headers(json).loginAs(user)).assertStatus(404)
    ;(await collect(client, 'not-a-device-code')).assertBodyContains({ status: 'expired' })
  })

  test('a login approved before this version was deployed is to be started again', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    const login = await start(client)
    const key = `cli-login:code:${login.userCode}`
    const stored = JSON.parse((await redis.get(key)) ?? '{}')
    // What the version before kept: abilities, and no grant.
    const approved = { ...stored, status: 'approved', userId: user.id, abilities: ['read'] }
    await redis.set(key, JSON.stringify(approved), 'KEEPTTL')

    const collected = await collect(client, login.deviceCode)
    collected.assertStatus(200)
    assert.deepEqual(collected.body(), { status: 'expired' })
    assert.lengthOf(await ApiToken.query().where('userId', user.id), 0)
  })

  test('an account full of tokens cannot approve', async ({ client }) => {
    const user = await makeUser()
    for (let index = 0; index < API_TOKENS_PER_USER_MAX; index += 1) {
      await User.accessTokens.create(user, ['read'], { name: `t${index}` })
    }
    const login = await start(client)
    const answered = await client
      .put(`/cli/logins/${login.userCode}`)
      .headers(json)
      .loginAs(user)
      .json({ approved: true })
    answered.assertStatus(422)
  })
})
