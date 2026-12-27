import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { isCoreloomAuthEnabled } from '#app/auth/services/coreloom-auth'

/**
 * Guards what only makes sense for an account that has a password here. With Coreloom Auth, these
 * routes read as if they did not exist: they would be a second way in.
 */
export default class PasswordAccountsMiddleware {
  handle({ response }: HttpContext, next: NextFn) {
    if (isCoreloomAuthEnabled()) {
      return response.notFound({ error: { message: 'Accounts are managed by Coreloom Auth' } })
    }
    return next()
  }
}
