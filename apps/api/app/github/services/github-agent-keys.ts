import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { ApiTokenAbility } from '#app/api-tokens/constants/api-token'
import ApiToken from '#app/api-tokens/models/api-token'
import { mintApiToken } from '#app/api-tokens/services/mint-api-token'
import type { GithubFailure } from '#app/github/constants/github'
import GithubAgentKey from '#app/github/models/github-agent-key'
import GithubApi from '#app/github/services/github-api'
import {
  type GithubUserTokenProblem,
  holdConnection,
  withUserToken,
} from '#app/github/services/github-user-token'
import Project from '#app/projects/models/project'
import type User from '#app/users/models/user'

/** A repository as GitHub names it, never as a request does. */
export type AgentRepository = { id: number; owner: string; name: string }

/** What an agent's key is made for, as its owner approved it. */
export type GithubAgentGrant = {
  projectId: number
  /** The `github_user_tokens` row the repository was read with. */
  connectionId: number
  repository: AgentRepository
}

type ReachedRepository =
  | { status: 'reached'; connectionId: number; repository: AgentRepository }
  | { status: 'not_reached' }
  | { status: 'failed'; reason: GithubFailure | GithubUserTokenProblem['problem'] }

/** Asks GitHub whether the owner's connection reaches the repository. Never in a transaction. */
export async function findAgentRepository(
  user: User,
  repositoryId: number,
): Promise<ReachedRepository> {
  const github = await app.container.make(GithubApi)
  const read = await withUserToken(user, async (token, connectionId) => ({
    connectionId,
    answer: await github.readConnection(token),
  }))
  if ('problem' in read) return { status: 'failed', reason: read.problem }
  const { answer, connectionId } = read
  if (!answer.ok) return { status: 'failed', reason: answer.failure }
  const found = answer.value.repositories.find((item) => item.repositoryId === repositoryId)
  if (!found) return { status: 'not_reached' }
  const { owner, name } = found
  return { status: 'reached', connectionId, repository: { id: repositoryId, owner, name } }
}

/**
 * Makes the key and the row that binds it, together or not at all. `gone` when the connection or
 * the project it was approved with is no longer there; `limit` when the account is full of keys.
 */
export async function mintGithubAgentKey(
  user: User,
  { name, expiresInDays }: { name: string; expiresInDays: number },
  { projectId, connectionId, repository }: GithubAgentGrant,
): Promise<{ status: 'minted'; secret: string } | { status: 'gone' } | { status: 'limit' }> {
  return db.transaction(async (trx) => {
    // A disconnection takes the same locks: it comes before, and no key is made, or after, and
    // deletes this one.
    if (!(await holdConnection(trx, user, connectionId))) return { status: 'gone' }
    const project = await Project.query({ client: trx })
      .where('id', projectId)
      .where('userId', user.id)
      .forShare()
      .first()
    if (!project) return { status: 'gone' }
    const minted = await mintApiToken(
      user,
      { name, abilities: [ApiTokenAbility.Github], expiresInDays },
      trx,
    )
    if (!minted) return { status: 'limit' }
    await GithubAgentKey.create(
      {
        tokenId: minted.token.id,
        projectId,
        repositoryId: repository.id,
        repositoryOwner: repository.owner,
        repositoryName: repository.name,
      },
      { client: trx },
    )
    return { status: 'minted', secret: minted.secret }
  })
}

/**
 * Deletes the keys made for a project, before the project: the cascade only takes the rows that
 * bind them, and would leave keys that open nothing.
 */
export async function deleteProjectAgentKeys(
  trx: TransactionClientContract,
  projectId: number,
): Promise<void> {
  // A key being made holds the project: it is seen here, or finds no project.
  await Project.query({ client: trx }).where('id', projectId).select('id').forUpdate()
  const bound = GithubAgentKey.query({ client: trx }).where('projectId', projectId)
  await ApiToken.query({ client: trx }).whereIn('id', bound.select('tokenId')).delete()
}
