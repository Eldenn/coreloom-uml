import { defineConfig } from '@adonisjs/cors'
import { frontendOrigins } from '#app/shared/http/frontend-origins'
import env from '#start/env'

export default defineConfig({
  enabled: true,
  /**
   * Allow requests from the web SPA. Credentials (the session cookie) require
   * an explicit origin — no wildcard. Both localhost and 127.0.0.1 dev
   * origins are accepted (see frontendOrigins).
   */
  origin: frontendOrigins(env.get('FRONTEND_URL')),
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
  headers: true,
  /**
   * Headers the SPA may read on another origin: `Retry-After` tells it how long to wait after a
   * 429 of the rate limits.
   */
  exposeHeaders: ['X-Request-Id', 'Retry-After'],
  credentials: true,
  maxAge: 90,
})
