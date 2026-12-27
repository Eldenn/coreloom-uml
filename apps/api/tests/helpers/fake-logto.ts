import app from '@adonisjs/core/services/app'
import type { CoreloomAuthConfig } from '@coreloom-auth/adonis'
import { startFakeLogto } from '@coreloom-auth/adonis/testing'

/** Coreloom Auth, for the suite of that name: it signs in `logto.person` without asking anything. */
export const logto = await startFakeLogto()

/** To call before the first sign-in: the address is only read then. */
export function useFakeLogto(): () => Promise<void> {
  const { issuer, clientId, clientSecret } = logto
  Object.assign(app.config.get<CoreloomAuthConfig>('coreloom_auth'), {
    issuer,
    clientId,
    clientSecret,
  })
  return logto.close
}
