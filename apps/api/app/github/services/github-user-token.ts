import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import { z } from 'zod'
import { agentSecrets, agentSecretsAvailable } from '#app/agent-configs/services/agent-tool-secrets'
import ApiToken from '#app/api-tokens/models/api-token'
import { GITHUB_USER_TOKEN, GithubFailure } from '#app/github/constants/github'
import GithubAgentKey from '#app/github/models/github-agent-key'
import GithubUserToken from '#app/github/models/github-user-token'
import GithubApi, { type GithubUserTokens } from '#app/github/services/github-api'
import {
  type GithubAppConfig,
  githubAppConfig,
  isOfCurrentApp,
} from '#app/github/services/github-app-config'
import { withRedisLock } from '#app/shared/redis/redis-lock'
import User from '#app/users/models/user'

/*
 * This module is the only code that seals, opens, refreshes or ends an owner's GitHub
 * authorization (`github_user_tokens`). A token is never answered, logged, traced, put in an
 * error, a job or Redis: `withUserToken` lends the user token to one call, and that is all.
 *
 * The keys made for agents (`github_agent_keys`) go whenever the authorization they were made
 * under goes, so a key never acts as another GitHub account connected later.
 *
 * An authorization belongs to the GitHub App it was given to: one of another App than the current
 * one is read as absent, and its tokens are never sent to GitHub with the current credentials.
 */

type Owner = Pick<User, 'id'>

/** Why there is no token to use; `reconnect` when only the owner can mend it. */
export type GithubUserTokenProblem = {
  problem: 'not_connected' | 'reconnect' | 'unreachable' | 'unavailable'
}

/** An authorization whose row is deleted, still to be ended on GitHub. */
export type HeldAuthorization = {
  userId: number
  /** The App it was given to; null when not known. */
  appId: number | null
  githubUserId: number
  /** Null when they cannot be opened here: GitHub cannot be told. */
  tokens: GithubUserTokens | null
}

const storedTokens = z.object({
  accessToken: z.string(),
  expiresAt: z.coerce.date(),
  refreshToken: z.string(),
  refreshExpiresAt: z.coerce.date(),
})

const purposeOf = (userId: number) => `github-user-token:${String(userId)}`

function seal(userId: number, tokens: GithubUserTokens): string {
  return agentSecrets().encrypt(JSON.stringify(tokens), { purpose: purposeOf(userId) })
}

/** A row's tokens, or null when they do not open (another key, a row sealed for another account). */
function open(row: GithubUserToken): GithubUserTokens | null {
  if (!agentSecretsAvailable()) return null
  const plain = agentSecrets().decrypt<unknown>(row.sealedTokens, purposeOf(row.userId))
  return typeof plain === 'string' ? storedTokens.parse(JSON.parse(plain)) : null
}

function isEnding(tokens: GithubUserTokens): boolean {
  return tokens.expiresAt.getTime() - Date.now() <= GITHUB_USER_TOKEN.refreshMarginMs
}

/**
 * Keeps the authorization the user just gave to the App `config`. The same GitHub account takes the
 * new tokens and keeps the agents' keys; another account, or another App, replaces the first, whose
 * keys and authorization end.
 */
export async function saveUserTokens(
  config: GithubAppConfig,
  user: User,
  account: { id: number; login: string },
  tokens: GithubUserTokens,
): Promise<void> {
  const sealedTokens = seal(user.id, tokens)
  const appId = Number(config.appId)
  const replaced = await db.transaction(async (trx) => {
    await lockAccount(trx, user)
    const row = await GithubUserToken.query({ client: trx })
      .where('userId', user.id)
      .where('githubUserId', account.id)
      .forUpdate()
      .first()
    if (row && isOfCurrentApp(row.appId, config)) {
      row.merge({ appId, githubLogin: account.login, sealedTokens, version: row.version + 1 })
      await row.save()
      return []
    }
    const held = await dropAuthorizationOf(trx, user)
    await GithubUserToken.create(
      {
        userId: user.id,
        appId,
        githubUserId: account.id,
        githubLogin: account.login,
        sealedTokens,
        version: 1,
      },
      { client: trx },
    )
    return held
  })
  await revokeAuthorizations(config, replaced)
}

/**
 * Calls `use` with a user token that has at least a few minutes left, refreshed first when
 * needed, or says why there is none. `connectionId` is the row it came from. A refusal `use` meets
 * never ends the connection: only a refused refresh proves that the authorization is gone.
 */
export async function withUserToken<T>(
  user: Owner,
  use: (accessToken: string, connectionId: number) => Promise<T>,
): Promise<T | GithubUserTokenProblem> {
  const usable = await usableToken(user)
  return usable.status === 'usable'
    ? use(usable.accessToken, usable.connectionId)
    : { problem: usable.problem }
}

/**
 * Locks the account, then its connection, until `trx` ends; whether that connection is still the
 * one of this id, given to the App `config`. Another GitHub account, or a disconnection in between,
 * makes another id.
 */
export async function holdConnection(
  trx: TransactionClientContract,
  config: GithubAppConfig | null,
  user: Owner,
  connectionId: number,
): Promise<boolean> {
  await lockAccount(trx, user)
  const row = await GithubUserToken.query({ client: trx })
    .where('id', connectionId)
    .where('userId', user.id)
    .select('id', 'appId')
    .forUpdate()
    .first()
  return row !== null && isOfCurrentApp(row.appId, config)
}

/** The connected GitHub account, whether or not its token still works; null when there is none. */
export async function connectedLogin(user: Owner): Promise<string | null> {
  const row = await GithubUserToken.findBy('userId', user.id)
  return row && isOfCurrentApp(row.appId, await githubAppConfig()) ? row.githubLogin : null
}

/**
 * Disconnects: the row and the agents' keys go, then the whole authorization on GitHub. Whether
 * nothing is left there: false when GitHub did not confirm it.
 */
export async function forgetUserTokens(user: Owner): Promise<boolean> {
  const config = await githubAppConfig()
  const held = await db.transaction((trx) => dropAuthorizationOf(trx, user))
  return revokeAuthorizations(config, held)
}

/** Deletes the account's authorization and its agents' keys; the caller revokes after committing. */
export async function dropAuthorizationOf(
  trx: TransactionClientContract,
  user: Owner,
): Promise<HeldAuthorization[]> {
  // A connection being saved at the same time is seen or comes after, never half of it.
  await lockAccount(trx, user)
  const held = await dropAuthorizations(trx, (query) => query.where('userId', user.id))
  await deleteAgentKeys(trx, [user.id])
  return held
}

/** The same for every row `narrow` keeps. */
export async function dropAuthorizations(
  trx: TransactionClientContract,
  narrow: (
    query: ModelQueryBuilderContract<typeof GithubUserToken>,
  ) => ModelQueryBuilderContract<typeof GithubUserToken>,
): Promise<HeldAuthorization[]> {
  const rows = await narrow(GithubUserToken.query({ client: trx }))
    .orderBy('id')
    .forUpdate()
  if (rows.length === 0) return []
  await GithubUserToken.query({ client: trx })
    .whereIn(
      'id',
      rows.map((row) => row.id),
    )
    .delete()
  await deleteAgentKeys(
    trx,
    rows.map((row) => row.userId),
  )
  return rows.map((row) => ({
    userId: row.userId,
    appId: row.appId,
    githubUserId: row.githubUserId,
    tokens: open(row),
  }))
}

/**
 * Ends authorizations on GitHub, the tokens already given to agents included. Never inside a
 * transaction. One that fails is logged by ids: its rows are gone, and what was given out stops
 * by itself within 8 hours. So does one given to another App than `config`, which cannot end it.
 * Never throws, since the rows are already deleted; whether GitHub confirmed them all.
 */
export async function revokeAuthorizations(
  config: GithubAppConfig | null,
  held: readonly HeldAuthorization[],
): Promise<boolean> {
  let allRevoked = true
  // ponytail: in the request, by small batches; tokens cannot go through a job, so an instance
  // with thousands of connections would need its own way to remove the App.
  for (let start = 0; start < held.length; start += GITHUB_USER_TOKEN.revocationsAtOnce) {
    const batch = held.slice(start, start + GITHUB_USER_TOKEN.revocationsAtOnce)
    await Promise.all(
      batch.map(async ({ userId, appId, githubUserId, tokens }) => {
        const failure =
          config && tokens && isOfCurrentApp(appId, config)
            ? await revoke(config, tokens).catch(nameOf)
            : GithubFailure.Unavailable
        if (failure) {
          allRevoked = false
          logger.warn({ userId, githubUserId, failure }, 'GitHub authorization not revoked')
        }
      }),
    )
  }
  return allRevoked
}

/** An error's name only: its message is not ours, and could hold what was sent. */
function nameOf(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown'
}

/** Why GitHub did not end the authorization, or null when it did. */
async function revoke(
  config: GithubAppConfig,
  tokens: GithubUserTokens,
): Promise<GithubFailure | null> {
  const github = await app.container.make(GithubApi)
  let { accessToken } = tokens
  // GitHub ends an authorization by one of its live tokens.
  if (isEnding(tokens)) {
    const refreshed = await github.refreshUserTokens(config, tokens.refreshToken)
    if (refreshed.ok) accessToken = refreshed.value.accessToken
    else if (tokens.expiresAt.getTime() <= Date.now()) return refreshed.failure
  }
  const revoked = await github.revokeAuthorization(config, accessToken)
  return revoked.ok ? null : revoked.failure
}

async function lockAccount(trx: TransactionClientContract, user: Owner): Promise<void> {
  await User.query({ client: trx }).where('id', user.id).select('id').forUpdate().firstOrFail()
}

async function deleteAgentKeys(
  trx: TransactionClientContract,
  userIds: readonly number[],
): Promise<void> {
  await ApiToken.query({ client: trx })
    .whereIn('userId', [...userIds])
    .whereIn('id', GithubAgentKey.query({ client: trx }).select('tokenId'))
    .delete()
}

type Usable = { status: 'usable'; accessToken: string; connectionId: number }
type Unusable = { status: 'problem'; problem: GithubUserTokenProblem['problem'] }
type Ending = { status: 'ending'; row: GithubUserToken; tokens: GithubUserTokens }

const problem = (reason: Unusable['problem']): Unusable => ({ status: 'problem', problem: reason })

async function readToken(
  config: GithubAppConfig | null,
  user: Owner,
): Promise<Usable | Ending | Unusable> {
  const row = await GithubUserToken.findBy('userId', user.id)
  if (!row || !isOfCurrentApp(row.appId, config)) return problem('not_connected')
  const tokens = open(row)
  if (!tokens) return problem('reconnect')
  return isEnding(tokens)
    ? { status: 'ending', row, tokens }
    : { status: 'usable', accessToken: tokens.accessToken, connectionId: row.id }
}

async function usableToken(user: Owner): Promise<Usable | Unusable> {
  if (!agentSecretsAvailable()) return problem('unavailable')
  // Read once: the App a row is checked against is the one its tokens are sent with.
  const config = await githubAppConfig()
  const read = await readToken(config, user)
  if (read.status !== 'ending') return read
  if (!config) return problem('unavailable')
  const refreshed = await withRedisLock(
    {
      key: `github-user-token:refreshing:${String(user.id)}`,
      ttlMs: GITHUB_USER_TOKEN.lockTtlMs,
      waitMs: GITHUB_USER_TOKEN.lockWaitMs,
      retryMs: GITHUB_USER_TOKEN.lockRetryMs,
    },
    async () => {
      // The call that held the lock before may have refreshed it.
      const current = await readToken(config, user)
      return current.status === 'ending' ? refresh(config, current) : current
    },
  )
  return refreshed.acquired ? refreshed.value : problem('unreachable')
}

/** Trades the refresh token, which works once, and writes the new pair over the row it was in. */
async function refresh(config: GithubAppConfig, { row, tokens }: Ending) {
  const github = await app.container.make(GithubApi)
  const answer = await github.refreshUserTokens(config, tokens.refreshToken)
  if (!answer.ok) {
    if (answer.failure !== GithubFailure.Denied) return problem(answer.failure)
    const dropped = await db.transaction((trx) =>
      dropAuthorizations(trx, (query) => query.where('id', row.id).where('version', row.version)),
    )
    return dropped.length > 0 ? problem('reconnect') : tokenWrittenMeanwhile(config, row)
  }
  if (await writeOver(config, row, answer.value)) {
    return {
      status: 'usable',
      accessToken: answer.value.accessToken,
      connectionId: row.id,
    } as const
  }
  await endOrphan(config, row, answer.value)
  return tokenWrittenMeanwhile(config, row)
}

/** Writes the pair only over the version that was read; whether it was written. */
async function writeOver(
  config: GithubAppConfig,
  row: GithubUserToken,
  tokens: GithubUserTokens,
): Promise<boolean> {
  const updated = await GithubUserToken.query()
    .where('id', row.id)
    .where('version', row.version)
    .update({
      // GitHub took the refresh token with this App's credentials, so a row that names none is its.
      appId: Number(config.appId),
      sealedTokens: seal(row.userId, tokens),
      version: row.version + 1,
      updatedAt: new Date(),
    })
  return Number(updated[0] ?? 0) > 0
}

/** Ends a pair whose row was deleted or replaced while GitHub answered. */
async function endOrphan(
  config: GithubAppConfig,
  row: GithubUserToken,
  tokens: GithubUserTokens,
): Promise<void> {
  const current = await GithubUserToken.findBy('userId', row.userId)
  if (current?.githubUserId === row.githubUserId && isOfCurrentApp(current.appId, config)) {
    // Connected again as the same account: ending the authorization would end that one too.
    const github = await app.container.make(GithubApi)
    await github.revokeUserToken(config, tokens.accessToken)
    return
  }
  await revokeAuthorizations(config, [
    { userId: row.userId, appId: row.appId, githubUserId: row.githubUserId, tokens },
  ])
}

async function tokenWrittenMeanwhile(
  config: GithubAppConfig,
  row: GithubUserToken,
): Promise<Usable | Unusable> {
  const current = await readToken(config, { id: row.userId })
  return current.status === 'ending' ? problem('unreachable') : current
}
