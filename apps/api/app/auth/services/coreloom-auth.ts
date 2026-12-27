import env from '#start/env'

const VARIABLES = ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET'] as const

export type CoreloomAuthSettings = { issuer: string; clientId: string; clientSecret: string }

/**
 * What Coreloom Auth gave to this instance, or null when it is not used: accounts then have a
 * password here. Half of the settings is a mistake, not a choice.
 */
export function coreloomAuthFrom(
  values: Partial<Record<(typeof VARIABLES)[number], string>>,
): CoreloomAuthSettings | null {
  const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: clientId, OIDC_CLIENT_SECRET: clientSecret } = values
  if (issuer && clientId && clientSecret) return { issuer, clientId, clientSecret }
  if (!issuer && !clientId && !clientSecret) return null
  throw new Error(`Coreloom Auth needs all of ${VARIABLES.join(', ')}, or none`)
}

export function coreloomAuthSettings(): CoreloomAuthSettings | null {
  return coreloomAuthFrom({
    OIDC_ISSUER: env.get('OIDC_ISSUER'),
    OIDC_CLIENT_ID: env.get('OIDC_CLIENT_ID'),
    OIDC_CLIENT_SECRET: env.get('OIDC_CLIENT_SECRET'),
  })
}

/** Whether people sign in with Coreloom Auth, and so have no password here. */
export function isCoreloomAuthEnabled(): boolean {
  return coreloomAuthSettings() !== null
}
