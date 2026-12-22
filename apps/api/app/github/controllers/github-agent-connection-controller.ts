import type { HttpContext } from '@adonisjs/core/http'
import app from '@adonisjs/core/services/app'
import { agentSecretsAvailable } from '#app/agent-configs/services/agent-tool-secrets'
import { GithubFailure } from '#app/github/constants/github'
import {
  GITHUB_APP_OFF,
  GITHUB_DENIED,
  GITHUB_STATE_REFUSED,
  GITHUB_UNREACHABLE,
} from '#app/github/controllers/github-connection-controller'
import { AGENT_GITHUB_NOT_FOUND, agentGithubEnabled } from '#app/github/services/agent-github-flag'
import GithubApi from '#app/github/services/github-api'
import { authorizeUrl, githubAppConfig, installUrl } from '#app/github/services/github-app-config'
import { createGithubAgentState, readGithubAgentState } from '#app/github/services/github-state'
import {
  connectedLogin,
  forgetUserTokens,
  type GithubUserTokenProblem,
  saveUserTokens,
  withUserToken,
} from '#app/github/services/github-user-token'
import {
  completeGithubConnectionInput,
  GithubConnectionTarget,
  startGithubConnectionInput,
} from '#app/github/validators/github-input'
import type {
  GithubAgentConnectionCompleteOutput,
  GithubAgentConnectionOutput,
  GithubAgentDisconnectionOutput,
  GithubAgentRepositoriesOutput,
} from '#app/github/validators/github-output'
import type User from '#app/users/models/user'

export const AGENT_GITHUB_UNAVAILABLE = {
  error: { message: 'GitHub for agents is not configured on this instance.' },
} as const
export const GITHUB_APP_REFUSED = {
  error: { message: 'GitHub refuses the App of this server. Ask its administrator.' },
} as const
export const GITHUB_NOT_CONNECTED = {
  error: { message: 'Connect GitHub for your agents first.' },
} as const
export const GITHUB_RECONNECT = {
  error: { message: 'The GitHub connection of your agents ended. Connect it again.' },
} as const

/**
 * The connection that lets the user's agents act on GitHub in their name, behind `agent-github`
 * and `agent-tools` (404 while either is off). Unlike the code maps' connection, it is kept,
 * sealed (`github-user-token.ts`); no route here answers a token.
 */
export default class GithubAgentConnectionController {
  /**
   * `GET /github/agent-connection`: a connection is described whatever GitHub answers, so that it
   * can always be ended.
   */
  async show({ auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentGithubEnabled(user))) return response.notFound(AGENT_GITHUB_NOT_FOUND)
    if (!agentSecretsAvailable()) return response.serviceUnavailable(AGENT_GITHUB_UNAVAILABLE)
    const available = (await githubAppConfig()) !== null
    const access = await readAccess(user, available)
    // Read after: a refused refresh has just ended the connection.
    const login = await connectedLogin(user)
    if (login === null) {
      const none: GithubAgentConnectionOutput = {
        available,
        login,
        missingPermissions: [],
        problem: null,
      }
      return response.ok(none)
    }
    const output: GithubAgentConnectionOutput = { available, login, ...access }
    return response.ok(output)
  }

  /**
   * `POST /github/agent-connection/start` `{ target, returnTo?, state? }`: the GitHub page to
   * open, as `POST /github/connection/start` gives it.
   */
  async start({ auth, request, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentGithubEnabled(user))) return response.notFound(AGENT_GITHUB_NOT_FOUND)
    if (!agentSecretsAvailable()) return response.serviceUnavailable(AGENT_GITHUB_UNAVAILABLE)
    const config = await githubAppConfig()
    if (!config) return response.notFound(GITHUB_APP_OFF)
    const input = await request.validateUsing(startGithubConnectionInput)
    const carried = input.state ? readGithubAgentState(input.state, user) : null
    const state = createGithubAgentState(user, carried ?? input.returnTo)
    const url =
      input.target === GithubConnectionTarget.Install
        ? installUrl(config, state)
        : authorizeUrl(config, state)
    return response.ok({ url })
  }

  /** `POST /github/agent-connection` `{ code, state }`: GitHub's answer, from the callback page. */
  async store({ auth, request, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentGithubEnabled(user))) return response.notFound(AGENT_GITHUB_NOT_FOUND)
    if (!agentSecretsAvailable()) return response.serviceUnavailable(AGENT_GITHUB_UNAVAILABLE)
    const config = await githubAppConfig()
    if (!config) return response.notFound(GITHUB_APP_OFF)
    const { code, state } = await request.validateUsing(completeGithubConnectionInput)
    const returnTo = readGithubAgentState(state, user)
    if (!returnTo) return response.unprocessableEntity(GITHUB_STATE_REFUSED)

    const github = await app.container.make(GithubApi)
    const tokens = await github.exchangeCodeForTokens(config, code)
    if (!tokens.ok) return refused(response, tokens.failure)
    let saved = false
    try {
      const access = await github.readAgentAccess(tokens.value.accessToken)
      if (!access.ok) return refused(response, access.failure)
      await saveUserTokens(user, access.value.user, tokens.value)
      saved = true
      const output: GithubAgentConnectionCompleteOutput = {
        available: true,
        login: access.value.user.login,
        missingPermissions: access.value.missingPermissions,
        problem: null,
        returnTo,
      }
      return response.ok(output)
    } finally {
      // This token only: the same GitHub account may have a connection that still works.
      if (!saved) await github.revokeUserToken(config, tokens.value.accessToken)
    }
  }

  /** `GET /github/agent-connection/repositories`: those the connection reaches. */
  async repositories({ auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentGithubEnabled(user))) return response.notFound(AGENT_GITHUB_NOT_FOUND)
    if (!agentSecretsAvailable()) return response.serviceUnavailable(AGENT_GITHUB_UNAVAILABLE)
    if (!(await githubAppConfig())) return response.notFound(GITHUB_APP_OFF)
    const github = await app.container.make(GithubApi)
    const read = await withUserToken(user, (token) => github.readConnection(token))
    if ('problem' in read) return refused(response, read.problem)
    if (!read.ok) return refused(response, read.failure)
    const output: GithubAgentRepositoriesOutput = {
      data: read.value.repositories.map(({ repositoryId, owner, name }) => ({
        id: repositoryId,
        owner,
        name,
      })),
    }
    return response.ok(output)
  }

  /**
   * `DELETE /github/agent-connection`: forgets the authorization and the agents' keys, whatever
   * GitHub answers, even without the App or the encryption keys. `revoked` is false when GitHub did
   * not confirm the end of the authorization: the owner has to end it there.
   */
  async destroy({ auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentGithubEnabled(user))) return response.notFound(AGENT_GITHUB_NOT_FOUND)
    const output: GithubAgentDisconnectionOutput = { revoked: await forgetUserTokens(user) }
    return response.ok(output)
  }
}

/** The rights the App still lacks for the user's agents, or why GitHub did not tell them. */
async function readAccess(
  user: User,
  available: boolean,
): Promise<Pick<GithubAgentConnectionOutput, 'missingPermissions' | 'problem'>> {
  const unread = (problem: GithubAgentConnectionOutput['problem']) => ({
    missingPermissions: null,
    problem,
  })
  if (!available) return unread('unavailable')
  const github = await app.container.make(GithubApi)
  const access = await withUserToken(user, (token) => github.readAgentAccess(token))
  if ('problem' in access) {
    const { problem } = access
    return unread(problem === 'unreachable' || problem === 'unavailable' ? problem : 'refused')
  }
  if (!access.ok) {
    return unread(access.failure === GithubFailure.Denied ? 'refused' : access.failure)
  }
  return { missingPermissions: access.value.missingPermissions, problem: null }
}

/** Why the owner's connection could not be used, as every route that uses it says it. */
export function refused(
  response: HttpContext['response'],
  reason: GithubFailure | GithubUserTokenProblem['problem'],
) {
  switch (reason) {
    case 'not_connected':
      return response.conflict(GITHUB_NOT_CONNECTED)
    case 'reconnect':
      return response.conflict(GITHUB_RECONNECT)
    case GithubFailure.Unreachable:
      return response.badGateway(GITHUB_UNREACHABLE)
    case GithubFailure.Unavailable:
      return response.serviceUnavailable(GITHUB_APP_REFUSED)
    case GithubFailure.Denied:
      return response.unprocessableEntity(GITHUB_DENIED)
  }
}
