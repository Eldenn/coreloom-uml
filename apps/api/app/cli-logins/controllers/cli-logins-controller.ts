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
import env from '#start/env'

const LOGIN_NOT_FOUND = {
  error: { message: 'This login is unknown or expired: run "coreloom-uml login" again.' },
} as const
const LOGIN_ANSWERED = { error: { message: 'This login was already answered.' } } as const

/**
 * The CLI's browser login. `start` and `collect` are called by the CLI with no key (throttled per
 * address); `show` and `answer` by the owner's page, with the session only, so a token never
 * approves a login.
 */
export default class CliLoginsController {
  async start({ request, response }: HttpContext) {
    const { client } = await request.validateUsing(startCliLoginInput)
    const { deviceCode, userCode, expiresAt } = await startCliLogin(client)
    const verificationUrl = `${env.get('FRONTEND_URL')}${CLI_LOGIN_PAGE}?code=${userCode}`
    return response.created({
      deviceCode,
      userCode,
      verificationUrl,
      expiresAt,
      interval: CLI_LOGIN_POLL_SECONDS,
    })
  }

  /** The CLI's poll: `approved` carries the new key, this once. */
  async collect({ request, response }: HttpContext) {
    const { deviceCode } = await request.validateUsing(collectCliLoginInput)
    const collected = await collectCliLogin(deviceCode)
    if (collected.status === 'limit') return response.unprocessableEntity(TOKEN_LIMIT_REACHED)
    if (collected.status === CliLoginStatus.Approved) {
      return response.ok({
        status: collected.status,
        secret: collected.secret,
        abilities: collected.abilities,
      })
    }
    return response.ok({ status: collected.status })
  }

  async show({ params, response }: HttpContext) {
    const login = isUserCode(params.userCode) ? await findCliLogin(params.userCode) : null
    if (!login) return response.notFound(LOGIN_NOT_FOUND)
    return response.ok(login)
  }

  async answer({ params, request, auth, response }: HttpContext) {
    const { approved, write } = await request.validateUsing(answerCliLoginInput)
    const user = auth.getUserOrFail()
    if (!isUserCode(params.userCode) || !(await findCliLogin(params.userCode))) {
      return response.notFound(LOGIN_NOT_FOUND)
    }
    if (approved && !(await canHoldAnotherToken(user))) {
      return response.unprocessableEntity(TOKEN_LIMIT_REACHED)
    }
    const answered = await answerCliLogin(
      params.userCode,
      approved
        ? {
            approved: true,
            user,
            abilities: write
              ? [ApiTokenAbility.Read, ApiTokenAbility.Write]
              : [ApiTokenAbility.Read],
          }
        : { approved: false },
    )
    if (!answered) return response.conflict(LOGIN_ANSWERED)
    return response.ok({ status: approved ? CliLoginStatus.Approved : CliLoginStatus.Denied })
  }
}
