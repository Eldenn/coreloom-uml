import type { HttpContext } from '@adonisjs/core/http'
import { ApiTokenAbility } from '#app/api-tokens/constants/api-token'
import { canHoldAnotherToken, TOKEN_LIMIT_REACHED } from '#app/api-tokens/services/mint-api-token'
import {
  CLI_LOGIN_PAGE,
  CLI_LOGIN_POLL_SECONDS,
  CliLoginStatus,
} from '#app/cli-logins/constants/cli-login'
import {
  answerCliLogin,
  type CliLoginGrant,
  collectCliLogin,
  findCliLogin,
  startCliLogin,
} from '#app/cli-logins/services/cli-logins'
import {
  answerCliLoginInput,
  collectCliLoginInput,
  isUserCode,
  startCliLoginInput,
} from '#app/cli-logins/validators/cli-logins-input'
import { AGENT_GITHUB_NOT_FOUND, agentGithubEnabled } from '#app/github/services/agent-github-flag'
import { findAgentRepository } from '#app/github/services/github-agent-keys'
import { answerGithubRefusal } from '#app/github/services/github-refusal'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'
import env from '#start/env'

const LOGIN_NOT_FOUND = {
  error: { message: 'This login is unknown or expired: run "coreloom-uml login" again.' },
} as const
const LOGIN_ANSWERED = { error: { message: 'This login was already answered.' } } as const
const LOGIN_MISMATCH = {
  error: {
    message:
      'A GitHub login is approved with a repository and a commit identity and nothing else, any other login without them.',
  },
} as const
const REPOSITORY_NOT_REACHED = {
  error: { message: 'Your GitHub connection does not reach this repository.' },
} as const

/**
 * The CLI's browser login. `start` and `collect` are called by the CLI with no key (throttled per
 * address); `show` and `answer` by the owner's page, with the session only, so a token never
 * approves a login.
 */
export default class CliLoginsController {
  async start({ request, response }: HttpContext) {
    const { client, github } = await request.validateUsing(startCliLoginInput)
    const { deviceCode, userCode, expiresAt } = await startCliLogin(client, github)
    const verificationUrl = `${env.get('FRONTEND_URL')}${CLI_LOGIN_PAGE}?code=${userCode}`
    return response.created({
      deviceCode,
      userCode,
      verificationUrl,
      expiresAt,
      interval: CLI_LOGIN_POLL_SECONDS,
    })
  }

  /** The CLI's poll: `approved` carries the new key, this once, and a GitHub login's identity. */
  async collect({ request, response }: HttpContext) {
    const { deviceCode } = await request.validateUsing(collectCliLoginInput)
    const collected = await collectCliLogin(deviceCode)
    if (collected.status === 'limit') return response.unprocessableEntity(TOKEN_LIMIT_REACHED)
    if (collected.status === CliLoginStatus.Approved) {
      return response.ok({
        status: collected.status,
        secret: collected.secret,
        abilities: collected.abilities,
        git: collected.git,
      })
    }
    return response.ok({ status: collected.status })
  }

  /** `github.project` is null when the project is not the reader's: nothing tells whose it is. */
  async show({ params, auth, response }: HttpContext) {
    const found = isUserCode(params.userCode) ? await findCliLogin(params.userCode) : null
    if (!found) return response.notFound(LOGIN_NOT_FOUND)
    const { projectId, ...login } = found
    if (projectId === null) return response.ok({ ...login, github: null })

    const user = auth.getUserOrFail()
    if (!(await agentGithubEnabled(user))) return response.notFound(AGENT_GITHUB_NOT_FOUND)
    const project = await findOwnedProject(projectId, user)
    return response.ok({
      ...login,
      github: { project: project && { id: project.id, name: project.name } },
    })
  }

  async answer({ params, request, auth, response }: HttpContext) {
    const { approved, write, github } = await request.validateUsing(answerCliLoginInput)
    const user = auth.getUserOrFail()
    const login = isUserCode(params.userCode) ? await findCliLogin(params.userCode) : null
    if (!login) return response.notFound(LOGIN_NOT_FOUND)
    if (!approved) {
      const denied = await answerCliLogin(login.userCode, { approved: false })
      if (!denied) return response.conflict(LOGIN_ANSWERED)
      return response.ok({ status: CliLoginStatus.Denied })
    }

    let grant: CliLoginGrant
    if (login.projectId === null) {
      if (github) return response.unprocessableEntity(LOGIN_MISMATCH)
      grant = {
        kind: 'account',
        abilities: write ? [ApiTokenAbility.Read, ApiTokenAbility.Write] : [ApiTokenAbility.Read],
      }
    } else {
      if (!(await agentGithubEnabled(user))) return response.notFound(AGENT_GITHUB_NOT_FOUND)
      if (!github || write) return response.unprocessableEntity(LOGIN_MISMATCH)
      const project = await findOwnedProject(login.projectId, user)
      if (!project) return response.notFound(PROJECT_NOT_FOUND)
      const found = await findAgentRepository(user, github.repositoryId)
      if (found.status === 'failed') return answerGithubRefusal(response, found.reason)
      if (found.status === 'not_reached') {
        return response.unprocessableEntity(REPOSITORY_NOT_REACHED)
      }
      grant = {
        kind: 'github',
        projectId: project.id,
        connectionId: found.connectionId,
        repository: found.repository,
        git: { name: github.gitName, email: github.gitEmail },
      }
    }
    if (!(await canHoldAnotherToken(user))) {
      return response.unprocessableEntity(TOKEN_LIMIT_REACHED)
    }
    if (!(await answerCliLogin(login.userCode, { approved: true, user, grant }))) {
      return response.conflict(LOGIN_ANSWERED)
    }
    return response.ok({ status: CliLoginStatus.Approved })
  }
}
