import { generateKeyPairSync } from 'node:crypto'
import type { GithubUserTokens } from '#app/github/services/github-api'
import { type GithubAppConfig, githubAppConfig } from '#app/github/services/github-app-config'
import * as userTokens from '#app/github/services/github-user-token'
import type User from '#app/users/models/user'

/** The App of a connection whose test sets none up. */
const NO_APP_SET_UP: GithubAppConfig = {
  source: 'environment',
  appId: '123456',
  slug: 'coreloom-uml-test',
  name: 'coreloom-uml-test',
  clientId: 'Iv23liTestClient',
  clientSecret: 'client-secret-for-tests',
  privateKey: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey,
  webhookSecret: null,
  owner: null,
}

/** Connects the user's agents, as an authorization given to the current GitHub App does. */
export async function saveUserTokens(
  user: User,
  account: { id: number; login: string },
  tokens: GithubUserTokens,
): Promise<void> {
  const config = (await githubAppConfig()) ?? NO_APP_SET_UP
  await userTokens.saveUserTokens(config, user, account, tokens)
}
