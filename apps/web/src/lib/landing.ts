import { z } from 'zod'

/** The reasons Coreloom Auth's package gives for a failed sign-in; any other reads as `failed`. */
const signInError = z.enum(['cancelled', 'expired', 'email_in_use', 'failed']).catch('failed')
export type SignInError = z.infer<typeof signInError>

/**
 * Coreloom Auth's refusal comes back on the page people wanted, as `auth_error`: takes it out of
 * that page's address.
 */
export function readLanding(path: string): { path: string; error?: SignInError } {
  const [before = '', hash = ''] = path.split('#', 2)
  const [pathname = '', search] = before.split('?', 2)
  const params = new URLSearchParams(search)
  const reason = params.get('auth_error')
  if (reason === null) return { path }
  params.delete('auth_error')
  const query = params.size > 0 ? `?${params.toString()}` : ''
  return {
    path: `${pathname}${query}${hash === '' ? '' : `#${hash}`}`,
    error: signInError.parse(reason),
  }
}
