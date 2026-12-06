import type { HttpContext } from '@adonisjs/core/http'
import { serializeToolVersion } from '#app/tools/serializers/tool-serializer'
import { reviewToolVersion } from '#app/tools/services/tools-catalog'
import { reviewToolVersionInput } from '#app/tools/validators/tools-input'

/**
 * The admin's review of one version of a catalog tool (`middleware.admin()`): only an approved
 * version is ever attached to an agent convention, the newest approved one of its tool.
 */
export default class AdminToolVersionsController {
  async update({ auth, params, request, response }: HttpContext) {
    const { status, reason } = await request.validateUsing(reviewToolVersionInput)
    const outcome = await reviewToolVersion(Number(params.id), status, auth.getUserOrFail(), reason)
    if ('notFound' in outcome) {
      return response.notFound({ error: { message: 'Version not found' } })
    }
    if ('unsupported' in outcome) {
      return response.conflict({
        error: {
          message: 'This version is not a tool Coreloom UML can attach',
          problem: outcome.unsupported,
        },
      })
    }
    return response.ok({ version: serializeToolVersion(outcome.version) })
  }
}
