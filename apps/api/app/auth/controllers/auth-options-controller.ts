import type { HttpContext } from '@adonisjs/core/http'
import { isCoreloomAuthEnabled } from '#app/auth/services/coreloom-auth'
import { isRegistrationEnabled } from '#app/auth/services/default-account'

/** What the sign-in screens may offer (RM-06: the sign-up link only when sign-up is open), and how. */
export default class AuthOptionsController {
  async handle({ response }: HttpContext) {
    return response.ok({
      registrationEnabled: isRegistrationEnabled(),
      coreloomAuth: isCoreloomAuthEnabled(),
    })
  }
}
