import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { agentSecretsAvailable } from '#app/agent-configs/services/agent-tool-secrets'
import { holdsGithubCli } from '#app/agent-configs/services/agent-tools'
import { ApiTokenAbility } from '#app/api-tokens/constants/api-token'
import ApiToken from '#app/api-tokens/models/api-token'
import { mintApiToken } from '#app/api-tokens/services/mint-api-token'
import type { GithubFailure } from '#app/github/constants/github'
import GithubAgentKey from '#app/github/models/github-agent-key'
import GithubApi, { type GithubNarrowedToken } from '#app/github/services/github-api'
import { githubAppConfig } from '#app/github/services/github-app-config'
import {
  type GithubUserTokenProblem,
  holdConnection,
  withUserToken,
} from '#app/github/services/github-user-token'
import Project from '#app/projects/models/project'
import { findOwnedProject } from '#app/projects/services/owned-project'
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
  const config = await githubAppConfig()
  return db.transaction(async (trx) => {
    // A disconnection takes the same locks: it comes before, and no key is made, or after, and
    // deletes this one.
    if (!(await holdConnection(trx, config, user, connectionId))) return { status: 'gone' }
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

type Closed = {
  status: 'closed'
  reason: 'key_ended' | 'tool_not_held'
  key: GithubAgentKey | null
}

/** Why an agent's key gives no token; `key` is null when nothing binds it. */
type RefusedToken = {
  status: 'refused'
  reason: Closed['reason'] | 'not_configured' | GithubFailure | GithubUserTokenProblem['problem']
  key: GithubAgentKey | null
}

type AgentToken = ({ status: 'given'; key: GithubAgentKey } & GithubNarrowedToken) | RefusedToken

/**
 * What binds an agent's key, while its project still follows conventions that hold the GitHub
 * CLI. A key goes with the authorization it was made under, so one still there proves that no
 * other GitHub account was connected since.
 */
async function openKey(
  user: User,
  tokenId: number,
): Promise<{ status: 'open'; key: GithubAgentKey } | Closed> {
  const key = await GithubAgentKey.findBy('tokenId', tokenId)
  if (!key) return { status: 'closed', reason: 'key_ended', key }
  const project = await findOwnedProject(key.projectId, user)
  return project?.agentConfigId && (await holdsGithubCli(project.agentConfigId))
    ? { status: 'open', key }
    : { status: 'closed', reason: 'tool_not_held', key }
}

/**
 * A GitHub token for the one repository of an agent's key. Nothing the caller sends, nor what the
 * project follows on GitHub, changes the repository. Never in a transaction.
 */
export async function narrowedAgentToken(user: User, tokenId: number): Promise<AgentToken> {
  const opened = await openKey(user, tokenId)
  if (opened.status === 'closed') return { ...opened, status: 'refused' }
  const { key } = opened
  const refusedFor = (reason: RefusedToken['reason']): RefusedToken => ({
    status: 'refused',
    reason,
    key,
  })
  const config = await githubAppConfig()
  if (!config || !agentSecretsAvailable()) return refusedFor('not_configured')

  const github = await app.container.make(GithubApi)
  const repository = { id: key.repositoryId, owner: key.repositoryOwner }
  const narrowed = await withUserToken(user, (token) =>
    github.narrowUserToken(config, token, repository),
  )
  if ('problem' in narrowed) return refusedFor(narrowed.problem)
  if (!narrowed.ok) return refusedFor(narrowed.failure)
  // Any of it may have changed while GitHub answered. The token is forgotten, not ended: GitHub
  // does not say whether ending it would spare the authorization it comes from.
  const still = await openKey(user, tokenId)
  if (still.status === 'closed') return refusedFor(still.reason)
  return { status: 'given', key, ...narrowed.value }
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
