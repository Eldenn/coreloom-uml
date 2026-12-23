import { generateKeyPairSync } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import GithubRepositoryGrant from '#app/github/models/github-repository-grant'
import GithubApi, { type GithubResult } from '#app/github/services/github-api'
import env from '#start/env'
import type { FakeSourceSandboxes } from '#tests/helpers/fake-source-sandbox'

/*
 * A stand-in for GitHub where a private repository is read through the GitHub App: the App's
 * settings, a user's grant on `https://github.com/acme/shop`, and what GitHub answers for its
 * installation token and for whether the user still reads it. GitHub is never reached.
 */

export const GITHUB_TOKEN = 'ghs_review_session_token_0001'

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
export function withGithubApp() {
  const keys = Object.keys(APP_ENV) as (keyof typeof APP_ENV)[]
  const previous = keys.map((key) => [key, env.get(key as never)] as const)
  for (const key of keys) env.set(key as never, APP_ENV[key] as never)
  return () => {
    for (const [key, value] of previous) env.set(key as never, (value ?? '') as never)
  }
}

export class FakeGithubApi extends GithubApi {
  revoked: string[] = []
  /** What GitHub answers when asked for an installation token. */
  token: GithubResult<string> = { ok: true, value: GITHUB_TOKEN }
  /** What GitHub answers when asked whether the user still reads the repository. */
  access: GithubResult<boolean> = { ok: true, value: true }

  constructor(private sandboxes: FakeSourceSandboxes) {
    super()
  }

  override async installationToken(): Promise<GithubResult<string>> {
    this.sandboxes.events.push('token')
    return this.token
  }

  override async revokeInstallationToken(token: string): Promise<GithubResult<unknown>> {
    this.sandboxes.events.push('revoke')
    this.revoked.push(token)
    return { ok: true, value: null }
  }

  override async canRead(): Promise<GithubResult<boolean>> {
    return this.access
  }
}

/** Grants `userId` the private repository, and swaps GitHub in; restore `GithubApi` after. */
export async function usePrivateRepository(userId: number, sandboxes: FakeSourceSandboxes) {
  await GithubRepositoryGrant.create({
    userId,
    githubUserId: 501,
    githubLogin: 'octo',
    installationId: 77,
    repositoryId: 9001,
    owner: 'Acme',
    name: 'Shop',
    private: true,
    defaultBranch: 'main',
  })
  const github = new FakeGithubApi(sandboxes)
  app.container.swap(GithubApi, () => github)
  return github
}
