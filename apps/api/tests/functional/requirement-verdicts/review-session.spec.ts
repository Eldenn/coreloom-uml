import { generateKeyPairSync } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import { test } from '@japa/runner'
import { REPOSITORY_SANDBOX } from '#app/assistant/constants/repository'
import { cloneCredential, cloneSecretFile } from '#app/assistant/services/repository-commands'
import RepositorySandbox from '#app/assistant/services/repository-sandbox'
import GithubRepositoryGrant from '#app/github/models/github-repository-grant'
import GithubApi, { type GithubResult } from '#app/github/services/github-api'
import Project from '#app/projects/models/project'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import {
  openReviewSandbox,
  resumeReviewSandbox,
} from '#app/requirement-verdicts/services/requirement-review-session'
import User from '#app/users/models/user'
import env from '#start/env'
import { type FakeSourceSandboxes, useFakeSourceSandbox } from '#tests/helpers/fake-source-sandbox'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

/*
 * The sandbox of a requirement review session, with a fake sandbox and a fake GitHub: cut off the
 * network before any file is read, the installation token of a private repository handed to the
 * clone alone and revoked even when the clone fails, and no secret taken by a resumed sandbox.
 */

const TOKEN = 'ghs_review_session_token_0001'
const REPOSITORY = 'https://github.com/acme/shop'
const TARGET = {
  repository: { owner: 'acme', name: 'shop', url: REPOSITORY },
  commit: 'b'.repeat(40),
}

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

class FakeGithubApi extends GithubApi {
  sandboxes!: FakeSourceSandboxes
  revoked: string[] = []

  override async installationToken(): Promise<GithubResult<string>> {
    this.sandboxes.events.push('token')
    return { ok: true, value: TOKEN }
  }

  override async revokeInstallationToken(token: string): Promise<GithubResult<unknown>> {
    this.sandboxes.events.push('revoke')
    this.revoked.push(token)
    return { ok: true, value: null }
  }

  override async canRead(): Promise<GithubResult<boolean>> {
    return { ok: true, value: true }
  }
}

async function privateRepository() {
  const user = await User.create({
    email: `review-session-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  await GithubRepositoryGrant.create({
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
  const github = new FakeGithubApi()
  app.container.swap(GithubApi, () => github)
  github.sandboxes = useFakeSourceSandbox(() => 'export const x = 1\n')
  return { user, github, sandboxes: github.sandboxes }
}

test.group('Requirement review session: its sandbox', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => withGithubApp())
  group.each.teardown(() => {
    app.container.restore(GithubApi)
    app.container.restore(RepositorySandbox)
  })

  test('the token goes to the clone alone, is revoked once it answered, then the sandbox is cut off', async ({
    assert,
  }) => {
    const { user, github, sandboxes } = await privateRepository()
    const sandboxId = await openReviewSandbox(TARGET, user)
    assert.equal(sandboxId, 'sbx-source')
    assert.deepEqual(sandboxes.events, ['token', 'fetch', 'revoke', 'isolate'])
    assert.deepEqual(sandboxes.writes, [
      { path: cloneSecretFile(REPOSITORY_SANDBOX.root), content: cloneCredential(TOKEN) },
    ])
    assert.deepEqual(github.revoked, [TOKEN])
    for (const secret of [TOKEN, cloneCredential(TOKEN)]) {
      assert.notInclude(JSON.stringify(sandboxes.runs), secret)
    }
    assert.equal(sandboxes.killed, 0)
  })

  test('a clone that fails: the token is revoked anyway and the sandbox killed', async ({
    assert,
  }) => {
    const { user, github, sandboxes } = await privateRepository()
    sandboxes.fetchExitCode = 128
    assert.equal(await openReviewSandbox(TARGET, user), 'unavailable')
    assert.deepEqual(github.revoked, [TOKEN])
    assert.deepEqual(sandboxes.killedIds, ['sbx-source'])
    assert.notInclude(sandboxes.events, 'isolate')
  })

  test('a sandbox E2B does not confirm cut off is killed, never handed out', async ({ assert }) => {
    const { user, sandboxes } = await privateRepository()
    sandboxes.isolateFails = true
    assert.equal(await openReviewSandbox(TARGET, user), 'unavailable')
    assert.deepEqual(sandboxes.killedIds, ['sbx-source'])
  })

  test('a resumed sandbox is cut off again before anything else and takes no secret', async ({
    assert,
  }) => {
    const { user, sandboxes } = await privateRepository()
    const sandboxId = await openReviewSandbox(TARGET, user)
    const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
    const review = await RequirementReview.create({
      projectId: project.id,
      userId: user.id,
      codeMapId: null,
      repositoryUrl: REPOSITORY,
      commit: TARGET.commit,
      providerKind: 'mistral',
      providerModel: 'mistral-small-latest',
      capUsd: 5,
      capTokens: null,
      spentUsd: 0,
      inputTokens: 0,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      calls: 0,
      sandboxId: sandboxId === 'unavailable' ? null : sandboxId,
      sandboxUsedAt: null,
      endedAt: null,
    })
    sandboxes.events.length = 0
    const resumed = await resumeReviewSandbox(review)
    assert.isNotNull(resumed)
    assert.deepEqual(sandboxes.events, ['resume', 'isolate'])
    assert.isFalse(await resumed?.writeSecret(cloneSecretFile(REPOSITORY_SANDBOX.root), TOKEN))
    assert.lengthOf(sandboxes.refusedWrites, 1)
    assert.lengthOf(sandboxes.writes, 1, 'only the clone took one')

    sandboxes.isolateFails = true
    assert.isNull(await resumeReviewSandbox(review))
    assert.isNull((await RequirementReview.findOrFail(review.id)).sandboxId)
    assert.include(sandboxes.killedIds, 'sbx-source')
  })
})
