import app from '@adonisjs/core/services/app'
import { defineConfig, stores } from '@adonisjs/session'
import env from '#start/env'

export default defineConfig({
  enabled: true,
  cookieName: 'coreloom-uml_session',
  clearWithBrowser: false,
  age: '2h',

  cookie: {
    path: '/',
    httpOnly: true,
    // `true` in production, but for a machine that serves its apps to itself over plain HTTP, as
    // Coreloom Hub does; override with SESSION_COOKIE_SECURE when needed.
    secure: env.get(
      'SESSION_COOKIE_SECURE',
      env.get('NODE_ENV') === 'production' && env.get('FRONTEND_URL').startsWith('https:'),
    ),
    // `lax` for a same-site SPA; set SESSION_COOKIE_SAME_SITE=none (with a
    // secure cookie) when the SPA is served from another domain.
    sameSite: env.get('SESSION_COOKIE_SAME_SITE', 'lax'),
  },

  // File-backed sessions — no Redis or database table needed for the MVP.
  // Tests set SESSION_DRIVER=memory (see .env.test) so the in-process Japa
  // session client and the app share the same in-memory store. Deploys that
  // run stateless (multiple replicas, no shared disk) set SESSION_DRIVER=cookie
  // to keep the encrypted session payload in the client cookie instead.
  store: env.get('SESSION_DRIVER', 'file'),

  stores: {
    file: stores.file({
      location: app.tmpPath('sessions'),
    }),
    // Shared by the instances, and the only one that lets Coreloom Auth close a session.
    redis: stores.redis({ connection: 'main' }),
    // Reuses the `cookie` options above (secure, sameSite, httpOnly).
    cookie: stores.cookie(),
  },
})
