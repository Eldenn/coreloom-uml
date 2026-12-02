import type { HttpContext } from '@adonisjs/core/http'
import { exportBundle } from '#app/transfers/services/export-bundle'
import { exportInput } from '#app/transfers/validators/transfers-input'

export default class ExportsController {
  /**
   * `POST /exports`: the export file of the caller's work, or of the part the body names. An id
   * that is not the caller's names nothing. Nothing is stored.
   */
  async store({ request, auth, response }: HttpContext) {
    const selection = await request.validateUsing(exportInput)
    return response.ok(await exportBundle(auth.getUserOrFail(), selection))
  }
}
