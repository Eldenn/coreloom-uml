import db from '@adonisjs/lucid/services/db'
import { parseGithubRepository } from '#app/code-maps/services/github-repository'
import GithubRepositoryGrant from '#app/github/models/github-repository-grant'
import type { GithubConnection } from '#app/github/services/github-api'
import {
  type GithubAppConfig,
  githubAppConfig,
  isOfCurrentApp,
} from '#app/github/services/github-app-config'
import type User from '#app/users/models/user'

/**
 * The repositories a user reads through the GitHub App. A connection replaces them all with what
 * GitHub lists for the user; webhooks remove what GitHub took away in between. Those obtained
 * through another App than the current one are read as absent.
 */

/** Replaces the user's grants with the repositories of a connection made through the App `config`. */
export async function replaceGrants(
  config: GithubAppConfig,
  user: User,
  connection: GithubConnection,
): Promise<void> {
  await db.transaction(async (trx) => {
    await GithubRepositoryGrant.query({ client: trx }).where('userId', user.id).delete()
    if (connection.repositories.length === 0) return
    await GithubRepositoryGrant.createMany(
      connection.repositories.map((repository) => ({
        userId: user.id,
        appId: Number(config.appId),
        githubUserId: connection.user.id,
        githubLogin: connection.user.login,
        installationId: repository.installationId,
        repositoryId: repository.repositoryId,
        owner: repository.owner,
        name: repository.name,
        private: repository.private,
        defaultBranch: repository.defaultBranch,
      })),
      { client: trx },
    )
  })
}

/** The user's grant on a repository, by its URL (GitHub names are case-insensitive). */
export async function findGrant(
  userId: number,
  repositoryUrl: string,
): Promise<GithubRepositoryGrant | null> {
  const repository = parseGithubRepository(repositoryUrl)
  if (!repository) return null
  const grant = await GithubRepositoryGrant.query()
    .where('userId', userId)
    .whereRaw('lower(owner) = ?', [repository.owner.toLowerCase()])
    .whereRaw('lower(name) = ?', [repository.name.toLowerCase()])
    .first()
  return grant && isOfCurrentApp(grant.appId, await githubAppConfig()) ? grant : null
}

export async function findGrantById(
  userId: number,
  repositoryId: number,
): Promise<GithubRepositoryGrant | null> {
  const grant = await GithubRepositoryGrant.query()
    .where('userId', userId)
    .where('repositoryId', repositoryId)
    .first()
  return grant && isOfCurrentApp(grant.appId, await githubAppConfig()) ? grant : null
}

export async function listGrants(userId: number): Promise<GithubRepositoryGrant[]> {
  const config = await githubAppConfig()
  const grants = await GithubRepositoryGrant.query()
    .where('userId', userId)
    .orderByRaw('lower(owner), lower(name)')
  return grants.filter((grant) => isOfCurrentApp(grant.appId, config))
}
