import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import { overTls } from '#app/agent-configs/controllers/agent-tool-launch-controller'
import { ApiTokenAbility } from '#app/api-tokens/constants/api-token'
import { GithubFailure } from '#app/github/constants/github'
import GithubAgentKey from '#app/github/models/github-agent-key'
import { AGENT_GITHUB_NOT_FOUND, agentGithubEnabled } from '#app/github/services/agent-github-flag'
import { narrowedAgentToken } from '#app/github/services/github-agent-keys'
import { AGENT_GITHUB_UNAVAILABLE, answerGithubRefusal } from '#app/github/services/github-refusal'
import type { GithubAgentTokenOutput } from '#app/github/validators/github-output'

const GITHUB_ABILITY_NEEDED = {
  error: { message: `This API token does not have the "${ApiTokenAbility.Github}" ability.` },
} as const
const PLAIN_HTTP_REFUSED = {
  error: { message: 'A GitHub token is only given over HTTPS.' },
} as const
const KEY_ENDED = {
  error: {
    message: 'This key no longer opens a repository: run "coreloom-uml login --github" again.',
  },
} as const
const TOOL_NOT_HELD = {
  error: { message: 'This project no longer follows conventions that hold the GitHub CLI.' },
} as const
const REPOSITORY_NOT_CONFIRMED = {
  error: {
    message:
      'GitHub did not confirm access to this repository. Check that the GitHub App is installed on it and holds the rights it asks for.',
  },
} as const

/**
 * `POST /github/agent-token`: what `coreloom-uml github` asks for at each `gh` or Git command, a
 * GitHub token narrowed to the repository its key was approved for. API keys with the `github`
 * ability only, over TLS, behind `agent-github` and `agent-tools`. This is the one place where a
 * GitHub token leaves the server; each answer is logged by ids, never a name or a token.
 */
export default class GithubAgentTokenController {
  async store({ request, auth, response }: HttpContext) {
    response.header('cache-control', 'no-store')
    const user = auth.use('api').getUserOrFail()
    const tokenId = Number(user.currentAccessToken.identifier)
    const refuse = (reason: string, ids: { projectId?: number; repositoryId?: number } = {}) =>
      logger.warn({ userId: user.id, tokenId, ...ids, reason }, 'GitHub token refused to an agent')

    if (!(await agentGithubEnabled(user))) {
      refuse('feature_off')
      return response.notFound(AGENT_GITHUB_NOT_FOUND)
    }
    if (!user.currentAccessToken.allows(ApiTokenAbility.Github)) {
      refuse('ability')
      return response.forbidden(GITHUB_ABILITY_NEEDED)
    }
    if (!overTls(request.protocol(), request.header('x-forwarded-proto'), request.host() ?? '')) {
      refuse('plain_http')
      return response.forbidden(PLAIN_HTTP_REFUSED)
    }
    const key = await GithubAgentKey.findBy('tokenId', tokenId)
    if (!key) {
      refuse('key_unbound')
      return response.forbidden(KEY_ENDED)
    }

    const ids = { projectId: key.projectId, repositoryId: key.repositoryId }
    const answer = await narrowedAgentToken(user, key)
    if (answer.status === 'refused') {
      refuse(answer.reason, ids)
      switch (answer.reason) {
        case 'tool_not_held':
          return response.notFound(TOOL_NOT_HELD)
        case 'not_configured':
          return response.serviceUnavailable(AGENT_GITHUB_UNAVAILABLE)
        case 'key_ended':
          return response.forbidden(KEY_ENDED)
        case GithubFailure.Denied:
          return response.unprocessableEntity(REPOSITORY_NOT_CONFIRMED)
        default:
          return answerGithubRefusal(response, answer.reason)
      }
    }
    logger.info({ userId: user.id, tokenId, ...ids }, 'GitHub token given to an agent')
    const { token, expiresAt, repository } = answer
    const output: GithubAgentTokenOutput = {
      token,
      expiresAt: expiresAt.toISOString(),
      repository: `${repository.owner}/${repository.name}`,
    }
    return response.ok(output)
  }
}
