import { generateKeyPairSync } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import { type AgentTool, GITHUB_CLI_TOOL, ToolKind, ToolSource } from '@coreloom-uml/catalog'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigTool from '#app/agent-configs/models/agent-config-tool'
import ApiToken from '#app/api-tokens/models/api-token'
import GithubCodeMapFollow from '#app/code-maps/models/github-code-map-follow'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { GithubFailure } from '#app/github/constants/github'
import GithubAgentKey from '#app/github/models/github-agent-key'
import GithubAppRegistration from '#app/github/models/github-app-registration'
import GithubUserToken from '#app/github/models/github-user-token'
import { mintGithubAgentKey } from '#app/github/services/github-agent-keys'
import GithubApi, {
  type GithubNarrowedToken,
  type GithubResult,
  type GithubUserTokens,
} from '#app/github/services/github-api'
import type { GithubAppConfig } from '#app/github/services/github-app-config'
import { saveRegistration } from '#app/github/services/github-app-manifest'
import { forgetUserTokens } from '#app/github/services/github-user-token'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { saveUserTokens } from '#tests/helpers/github-user-tokens'
import { captureLogs, dumpDatabase } from '#tests/helpers/leaks'

/**
 * `POST /github/agent-token`: the only route a `github` key opens, and the only place a GitHub
 * token leaves the server. GitHub is never called: `GithubApi` is swapped for a fake.
 */

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { ...ON, enabled: false }
const HOUR_MS = 3_600_000
const OCTO = { id: 501, login: 'octo' }
const HUBOT = { id: 502, login: 'hubot' }
const REPOSITORY = { id: 9001, owner: 'Acme', name: 'Shop' }
const NARROWED = 'ghu_narrowedToOneRepository'
const EXPIRES_AT = new Date('2030-01-01T08:00:00.000Z')
const PER_MINUTE = 60
const NOT_HELD = {
  error: { message: 'This project no longer follows conventions that hold the GitHub CLI.' },
}

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()

const pair = (name: string, hours = 8): GithubUserTokens => ({
  accessToken: `ghu_${name}`,
  expiresAt: new Date(Date.now() + hours * HOUR_MS),
  refreshToken: `ghr_${name}`,
  refreshExpiresAt: new Date(Date.now() + 4000 * HOUR_MS),
})

const failed = (failure: GithubFailure) => ({ ok: false, failure }) as const

const narrowedTo = (name: string) =>
  ({
    ok: true,
    value: {
      token: NARROWED,
      expiresAt: EXPIRES_AT,
      repository: { owner: REPOSITORY.owner, name },
    },
  }) as const

class FakeGithubApi extends GithubApi {
  /** What was narrowed, and for which repository. */
  asked: { token: string; repository: { id: number; owner: string } }[] = []
  /** The single tokens ended. */
  ended: string[] = []
  /** The whole authorizations ended, by one of their tokens. */
  authorizationsEnded: string[] = []
  narrowed: GithubResult<GithubNarrowedToken> = narrowedTo('Shop')
  refreshed: GithubResult<GithubUserTokens> = { ok: true, value: pair('refreshed') }
  /** What happens here while GitHub is answering. */
  duringNarrowing: () => Promise<void> = async () => {}

  override async narrowUserToken(
    _config: GithubAppConfig,
    token: string,
    { id, owner }: { id: number; owner: string },
  ) {
    this.asked.push({ token, repository: { id, owner } })
    await this.duringNarrowing()
    return this.narrowed
  }
  override async refreshUserTokens() {
    return this.refreshed
  }
  override async revokeAuthorization(_config: GithubAppConfig, token: string) {
    this.authorizationsEnded.push(token)
    return { ok: true, value: null } as const
  }
  override async revokeUserToken(_config: GithubAppConfig, token: string) {
    this.ended.push(token)
  }
}

let github = new FakeGithubApi()

async function attach(config: AgentConfig, tool: AgentTool) {
  return AgentConfigTool.create({ ...AgentConfigTool.columnsOf(tool), agentConfigId: config.id })
}

const bearer = (secret: string) => ({ ...json, authorization: `Bearer ${secret}` })

/** Binds an API key to the project and the repository, as the approval of a login does. */
const bind = (tokenId: number, project: Project) =>
  GithubAgentKey.create({
    tokenId,
    projectId: project.id,
    repositoryId: REPOSITORY.id,
    repositoryOwner: REPOSITORY.owner,
    repositoryName: REPOSITORY.name,
  })

async function makeKey(user: User, abilities: string[]) {
  const token = await User.accessTokens.create(user, abilities)
  return { id: Number(token.identifier), headers: bearer(token.value?.release() ?? '') }
}

/** An owner whose project follows conventions that hold the GitHub CLI, and an agent's key. */
async function setup() {
  const user = await User.create({
    email: `gh-token-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  await updateFlag(FeatureFlagKey.AgentGithub, ON, user)
  await updateFlag(FeatureFlagKey.AgentTools, ON, user)
  const config = await AgentConfig.create({
    userId: user.id,
    name: 'Storefront',
    targets: ['claude-code'],
    revision: 1,
  })
  const tool = await attach(config, GITHUB_CLI_TOOL)
  const project = await Project.create({
    userId: user.id,
    name: 'Storefront',
    description: null,
    agentConfigId: config.id,
  })
  await saveRegistration(
    {
      appId: 123456,
      slug: 'coreloom-uml-test',
      name: 'Coreloom UML test',
      clientId: 'Iv23liTestClient',
      owner: { login: 'octo', type: 'User' },
      credentials: { clientSecret: 'secret-for-tests', privateKey: PEM, webhookSecret: null },
    },
    user,
  )
  await saveUserTokens(user, OCTO, pair('owner'))
  const key = await makeKey(user, ['github'])
  await bind(key.id, project)
  return { user, config, tool, project, key }
}

const ask = (client: ApiClient, headers: Record<string, string>) =>
  client.post('/github/agent-token').headers(headers)

test.group('GitHub token for an agent', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    github = new FakeGithubApi()
    app.container.swap(GithubApi, () => github)
    return () => app.container.restore(GithubApi)
  })

  test("answers a token narrowed to the key's repository, and nothing else", async ({
    client,
    assert,
  }) => {
    const { key } = await setup()
    const response = await ask(client, key.headers)
    response.assertStatus(200)
    assert.deepEqual(response.body(), {
      token: NARROWED,
      expiresAt: EXPIRES_AT.toISOString(),
      repository: 'Acme/Shop',
    })
    assert.equal(response.header('cache-control'), 'no-store')
    assert.deepEqual(github.asked, [
      { token: 'ghu_owner', repository: { id: REPOSITORY.id, owner: 'Acme' } },
    ])
    assert.isNotNull((await ApiToken.findOrFail(key.id)).lastUsedAt)
  })

  test('takes a github key only: not a session, nor any other ability', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const session = await client.post('/github/agent-token').headers(json).loginAs(user)
    session.assertStatus(401)
    ;(await client.post('/github/agent-token').headers(json)).assertStatus(401)
    for (const abilities of [['read'], ['write'], ['read', 'write'], ['secrets']]) {
      const { id, headers } = await makeKey(user, abilities)
      // Bound like an agent's key, so that only its ability is in the way.
      await bind(id, project)
      ;(await ask(client, headers)).assertStatus(403)
    }
    assert.isEmpty(github.asked)
  })

  // `coreloom-uml pull` tells a key that still works from one that ended by these two answers.
  test('a github key opens no other route: 403 while it lives, 401 once revoked', async ({
    client,
  }) => {
    const { key } = await setup()
    const list = () => client.get('/agent-configs?perPage=1').headers(key.headers)
    ;(await list()).assertStatus(403)
    await ApiToken.query().where('id', key.id).delete()
    ;(await list()).assertStatus(401)
  })

  test('refuses a github key that is bound to no repository', async ({ client, assert }) => {
    const { key } = await setup()
    await GithubAgentKey.query().where('tokenId', key.id).delete()
    ;(await ask(client, key.headers)).assertStatus(403)
    assert.isEmpty(github.asked)
  })

  test('404 while either flag is off', async ({ client, assert }) => {
    const { user, key } = await setup()
    for (const [agentGithub, agentTools] of [
      [OFF, ON],
      [ON, OFF],
      [OFF, OFF],
    ] as const) {
      await updateFlag(FeatureFlagKey.AgentGithub, agentGithub, user)
      await updateFlag(FeatureFlagKey.AgentTools, agentTools, user)
      ;(await ask(client, key.headers)).assertStatus(404)
    }
    assert.isEmpty(github.asked)
  })

  test('404 once the project left its conventions or the GitHub CLI was detached', async ({
    client,
    assert,
  }) => {
    const { user, project, config, tool, key } = await setup()
    await project.merge({ agentConfigId: null }).save()
    ;(await ask(client, key.headers)).assertStatus(404)

    const other = await AgentConfig.create({
      userId: user.id,
      name: 'Other',
      targets: ['claude-code'],
      revision: 1,
    })
    await project.merge({ agentConfigId: other.id }).save()
    ;(await ask(client, key.headers)).assertStatus(404)

    await project.merge({ agentConfigId: config.id }).save()
    ;(await ask(client, key.headers)).assertStatus(200)
    await tool.delete()
    ;(await ask(client, key.headers)).assertStatus(404)
    assert.lengthOf(github.asked, 1)
  })

  test("an owner's MCP tool of the same slug is not the GitHub CLI", async ({ client, assert }) => {
    const { config, tool, key } = await setup()
    await tool.delete()
    await attach(config, {
      kind: ToolKind.McpHttp,
      source: ToolSource.Custom,
      slug: GITHUB_CLI_TOOL.slug,
      name: 'Mine',
      instructions: null,
      env: [],
      headers: [],
      url: 'https://mcp.example.com',
    })
    const response = await ask(client, key.headers)
    response.assertStatus(404)
    response.assertBodyContains(NOT_HELD)
    assert.isEmpty(github.asked)
  })

  test('the repository the project follows changes nothing', async ({ client, assert }) => {
    const { user, project, key } = await setup()
    await GithubCodeMapFollow.create({
      projectId: project.id,
      userId: user.id,
      repositoryId: 7,
      repositoryUrl: 'https://github.com/acme/other',
      branch: null,
    })
    const response = await client
      .post('/github/agent-token')
      .headers(key.headers)
      .json({ repositoryId: 7, repository: 'acme/other' })
    response.assertStatus(200)
    assert.equal(response.body().repository, 'Acme/Shop')
    assert.equal(github.asked[0]?.repository.id, REPOSITORY.id)
  })

  test('409 without a connection, and once when GitHub ended it', async ({ client, assert }) => {
    const { user, key } = await setup()
    await saveUserTokens(user, OCTO, pair('old', -1))
    github.refreshed = failed(GithubFailure.Denied)
    ;(await ask(client, key.headers)).assertStatus(409)
    // The key went with the authorization it was made under.
    ;(await ask(client, key.headers)).assertStatus(401)
    assert.isEmpty(github.asked)

    const unconnected = await setup()
    await GithubUserToken.query().where('userId', unconnected.user.id).delete()
    ;(await ask(client, unconnected.key.headers)).assertStatus(409)
  })

  test('gives no token, and no new key, under an authorization of another App', async ({
    client,
    assert,
  }) => {
    const { user, project, key } = await setup()
    const connection = await GithubUserToken.findByOrFail('userId', user.id)
    const mint = () =>
      mintGithubAgentKey(
        user,
        { name: 'laptop', expiresInDays: 90 },
        { projectId: project.id, connectionId: connection.id, repository: REPOSITORY },
      )
    assert.equal((await mint()).status, 'minted')
    await (await GithubAppRegistration.firstOrFail()).merge({ appId: 654321 }).save()
    ;(await ask(client, key.headers)).assertStatus(409)
    assert.equal((await mint()).status, 'gone')
    assert.isEmpty(github.asked)
  })

  test('says why GitHub gave no token, and keeps the connection and the key', async ({
    client,
    assert,
  }) => {
    const { user, key } = await setup()
    github.narrowed = failed(GithubFailure.Denied)
    const denied = await ask(client, key.headers)
    denied.assertStatus(422)
    assert.include(denied.body().error.message, 'did not confirm access to this repository')

    github.narrowed = failed(GithubFailure.Unreachable)
    ;(await ask(client, key.headers)).assertStatus(502)
    github.narrowed = failed(GithubFailure.Unavailable)
    ;(await ask(client, key.headers)).assertStatus(503)
    await GithubAppRegistration.query().delete()
    ;(await ask(client, key.headers)).assertStatus(503)

    assert.isNotNull(await GithubUserToken.findBy('userId', user.id))
    assert.isNotNull(await GithubAgentKey.findBy('tokenId', key.id))
  })

  test('a renamed repository is answered by its current name', async ({ client, assert }) => {
    const { key } = await setup()
    github.narrowed = narrowedTo('Boutique')
    const response = await ask(client, key.headers)
    response.assertStatus(200)
    assert.equal(response.body().repository, 'Acme/Boutique')
  })

  test('gives no token to a key whose authorization went while GitHub answered', async ({
    client,
    assert,
  }) => {
    for (const change of [
      async (user: User) => {
        await forgetUserTokens(user)
      },
      // Another GitHub account: its token must never serve a key made under the first.
      (user: User) => saveUserTokens(user, HUBOT, pair('hubot')),
    ]) {
      const { user, key } = await setup()
      github.duringNarrowing = () => change(user)
      const response = await ask(client, key.headers)
      response.assertStatus(403)
      assert.notInclude(JSON.stringify(response.body()), NARROWED)
    }
  })

  test('a key revoked while GitHub answered gets no token, and the connection stays', async ({
    client,
    assert,
  }) => {
    const { user, key } = await setup()
    github.duringNarrowing = async () => {
      await ApiToken.query().where('id', key.id).delete()
    }
    const response = await ask(client, key.headers)
    response.assertStatus(403)
    assert.notInclude(JSON.stringify(response.body()), NARROWED)
    assert.isNotNull(await GithubUserToken.findBy('userId', user.id))
    assert.isEmpty(github.ended)
    assert.isEmpty(github.authorizationsEnded)
  })

  test('gives no token when the project or the tool left while GitHub answered', async ({
    client,
    assert,
  }) => {
    for (const change of ['project', 'tool'] as const) {
      const { project, tool, key } = await setup()
      github.duringNarrowing = async () => {
        if (change === 'tool') await tool.delete()
        else await project.merge({ agentConfigId: null }).save()
      }
      const response = await ask(client, key.headers)
      response.assertStatus(404)
      response.assertBodyContains(NOT_HELD)
      assert.notInclude(JSON.stringify(response.body()), NARROWED)
    }
  })

  test('refuses plain HTTP but from this machine or a container on it', async ({
    client,
    assert,
  }) => {
    const { key } = await setup()
    const from = (headers: Record<string, string>) => ask(client, { ...key.headers, ...headers })
    ;(await from({ host: 'api.example.com' })).assertStatus(403)
    ;(await from({ host: 'host.docker.internal.example.com' })).assertStatus(403)
    assert.isEmpty(github.asked)
    ;(await from({ host: 'host.docker.internal:3333' })).assertStatus(200)
    ;(await from({ host: 'api.example.com', 'x-forwarded-proto': 'https' })).assertStatus(200)
  })

  test('429 past 60 a minute for the account, whatever the key', async ({ client, assert }) => {
    const { user, project, key } = await setup()
    const second = await makeKey(user, ['github'])
    await bind(second.id, project)
    for (let count = 0; count < PER_MINUTE; count += 1) {
      ;(await ask(client, count % 2 ? key.headers : second.headers)).assertStatus(200)
    }
    const refused = await ask(client, key.headers)
    refused.assertStatus(429)
    assert.isAbove(Number(refused.header('retry-after')), 0)
    ;(await ask(client, second.headers)).assertStatus(429)

    const other = await setup()
    ;(await ask(client, other.key.headers)).assertStatus(200)
  })

  test('logs one line of ids for each answer, and keeps the token nowhere', async ({
    client,
    assert,
  }) => {
    const { user, project, key } = await setup()
    const logs = captureLogs()
    try {
      await ask(client, key.headers)
      github.narrowed = failed(GithubFailure.Denied)
      await ask(client, key.headers)
    } finally {
      logs.restore()
    }
    const ids = {
      userId: user.id,
      tokenId: key.id,
      projectId: project.id,
      repositoryId: REPOSITORY.id,
    }
    const lines = logs.lines.filter((line) => line.includes('GitHub token'))
    assert.deepEqual(
      lines.map((line) => JSON.parse(line)),
      [
        [ids, 'GitHub token given to an agent'],
        [{ ...ids, reason: 'denied' }, 'GitHub token refused to an agent'],
      ],
    )
    const logged = logs.lines.join('\n')
    for (const secret of ['ghu_', 'ghr_', 'Shop', 'Acme', key.headers.authorization]) {
      assert.notInclude(logged, secret)
    }
    assert.notInclude(await dumpDatabase(), NARROWED)
  })
})
