import type { HttpContext } from '@adonisjs/core/http'
import { GithubFailure } from '#app/github/constants/github'
import type { GithubUserTokenProblem } from '#app/github/services/github-user-token'

export const GITHUB_DENIED = {
  error: { message: 'GitHub refused the connection. Try again.' },
} as const
export const GITHUB_UNREACHABLE = {
  error: { message: 'GitHub could not be reached. Try again later.' },
} as const
export const AGENT_GITHUB_UNAVAILABLE = {
  error: { message: 'GitHub for agents is not configured on this instance.' },
} as const
const GITHUB_APP_REFUSED = {
  error: { message: 'GitHub refuses the App of this server. Ask its administrator.' },
} as const
const GITHUB_NOT_CONNECTED = {
  error: { message: 'Connect GitHub for your agents first.' },
} as const
const GITHUB_RECONNECT = {
  error: { message: 'The GitHub connection of your agents ended. Connect it again.' },
} as const

/** Why the owner's connection could not be used, as every route that uses it says it. */
export function answerGithubRefusal(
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
