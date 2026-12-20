import type { HttpContext } from '@adonisjs/core/http'
import { accountDeprecatedCalls } from '#app/deprecated-calls/services/deprecated-calls'

/**
 * What the signed-in account still calls of the deprecated surfaces (a count and a last date
 * each), so that the Design tab can tell the owner their CI or agents still use them. Session
 * only, the caller's rows only. No flag: the rows are the caller's own.
 */
export default class DeprecatedCallsController {
  /** `GET /account/deprecated-calls` */
  async index({ auth, response }: HttpContext) {
    return response.ok(await accountDeprecatedCalls(auth.getUserOrFail()))
  }
}
