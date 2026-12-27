import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { isAdmin } from '#app/auth/services/admin'

/**
 * Guards a route behind the admin: see `#app/auth/services/admin`. Must run
 * *after* `middleware.auth()`. Anyone else gets a 404, as for a resource they don't own.
 */
export default class AdminMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    if (!isAdmin(ctx.auth.getUserOrFail())) {
      return ctx.response.notFound({ error: { message: 'Not found' } })
    }
    return next()
  }
}
