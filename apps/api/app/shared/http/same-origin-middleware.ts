import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { frontendOrigins } from '#app/shared/http/frontend-origins'
import env from '#start/env'

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS']

/**
 * Refuses a change asked by a page of another site or of another Coreloom app, which a browser
 * sends with the session cookie: apps installed side by side share one site, so `SameSite` does not
 * tell them apart, and CORS only hides the answer. Scripts and servers name no origin, and a
 * request with an API token does not lean on the cookie.
 */
export default class SameOriginMiddleware {
  handle({ request, response }: HttpContext, next: NextFn) {
    const origin = request.header('origin')
    const trusted =
      SAFE_METHODS.includes(request.method()) ||
      origin === undefined ||
      request.header('authorization') !== undefined ||
      frontendOrigins(env.get('FRONTEND_URL')).includes(origin)
    if (trusted) return next()
    return response.forbidden({ error: { message: 'Only the web app may ask for this' } })
  }
}
