import type { HttpContext } from '@adonisjs/core/http'
import { API_TOKEN_TYPE, ApiTokenAbility, SECRETS_ALONE } from '#app/api-tokens/constants/api-token'
import ApiToken from '#app/api-tokens/models/api-token'
import { serializeApiToken } from '#app/api-tokens/serializers/api-token-serializer'
import { mintApiToken, TOKEN_LIMIT_REACHED } from '#app/api-tokens/services/mint-api-token'
import { createApiTokenInput } from '#app/api-tokens/validators/api-tokens-input'
import { assertOwner } from '#app/shared/authorization/assert-owner'

const API_TOKEN_NOT_FOUND = { error: { message: 'API token not found' } } as const

/**
 * The signed-in user's API tokens. Reached with the session only: a token
 * cannot list, create or revoke tokens.
 */
export default class ApiTokensController {
  async index({ auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const tokens = await ApiToken.query()
      .where('userId', user.id)
      .where('type', API_TOKEN_TYPE)
      .preload('githubAgentKey', (query) => query.preload('project'))
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')

    return response.ok({ data: tokens.map(serializeApiToken) })
  }

  /** The secret is in this response only: the database keeps its hash. */
  async store({ request, auth, response }: HttpContext) {
    const { name, abilities, expiresInDays } = await request.validateUsing(createApiTokenInput)
    if (abilities.includes(ApiTokenAbility.Secrets) && abilities.length > 1) {
      return response.unprocessableEntity(SECRETS_ALONE)
    }

    const minted = await mintApiToken(auth.getUserOrFail(), { name, abilities, expiresInDays })
    if (!minted) return response.unprocessableEntity(TOKEN_LIMIT_REACHED)

    return response.created({ token: serializeApiToken(minted.token), secret: minted.secret })
  }

  /** Revoking deletes the token: requests that carry it get 401 from then on. */
  async destroy({ params, auth, response }: HttpContext) {
    const token = await ApiToken.query()
      .where('id', params.id)
      .where('type', API_TOKEN_TYPE)
      .first()
    if (!token || !assertOwner(token, auth.getUserOrFail())) {
      return response.notFound(API_TOKEN_NOT_FOUND)
    }

    await token.delete()

    return response.noContent()
  }
}
