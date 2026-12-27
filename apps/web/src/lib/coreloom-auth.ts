import { z } from 'zod'

import { apiBaseUrl } from '@/lib/client'

/** The API's page that leaves for Coreloom Auth, and brings people back to `returnTo`. */
export function signInAddress(returnTo: string): string {
  return `${apiBaseUrl}/auth/login?${new URLSearchParams({ return_to: returnTo }).toString()}`
}

const signedOut = z.object({ redirectTo: z.url({ protocol: /^https?$/ }) })

/**
 * Closes the session. With Coreloom Auth, the API answers with the address that signs out of the
 * other apps too, which only a real visit does; null otherwise.
 */
export async function signOut(): Promise<string | null> {
  const response = await fetch(`${apiBaseUrl}/auth/logout`, {
    method: 'POST',
    credentials: 'include',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  })
  // Already signed out.
  if (response.status === 401 || response.status === 204) return null
  if (!response.ok) throw new Error(`The sign-out answered ${String(response.status)}`)
  return signedOut.parse(await response.json()).redirectTo
}
