import { DateTime } from 'luxon'
import { isCoreloomAuthEnabled } from '#app/auth/services/coreloom-auth'
import User from '#app/users/models/user'
import env from '#start/env'

/** Same floor as the register and reset-password inputs. */
export const DEFAULT_ACCOUNT_PASSWORD_MIN_LENGTH = 12

export type DefaultAccountConfig = {
  email: string
  password: string
  fullName: string | null
}

export const EnsureDefaultAccountResult = {
  Created: 'created',
  Updated: 'updated',
  Unchanged: 'unchanged',
} as const
export type EnsureDefaultAccountResult =
  (typeof EnsureDefaultAccountResult)[keyof typeof EnsureDefaultAccountResult]

/** The variables the default account is made of, required in production. */
export const DEFAULT_ACCOUNT_REQUIRED = [
  'DEFAULT_ACCOUNT_EMAIL',
  'DEFAULT_ACCOUNT_PASSWORD',
] as const
type DefaultAccountVariable = (typeof DEFAULT_ACCOUNT_REQUIRED)[number]
type DefaultAccountValues = Partial<Record<DefaultAccountVariable | 'DEFAULT_ACCOUNT_NAME', string>>

/** The value, or undefined when it is missing or made of white space only (`"   "` is not set). */
function notBlank(value: string | undefined): string | undefined {
  return value?.trim() ? value : undefined
}

/**
 * Why this process cannot run without the default account, one line per missing variable, or
 * none: production needs both, development and test do not. Pure, so it is tested without a
 * production process. Only the web server (`start/default-account.ts`) and
 * `account:ensure-default` check it: a worker runs without the default account.
 */
export function defaultAccountProblems(
  nodeEnv: string,
  values: Partial<Record<DefaultAccountVariable, string>>,
): string[] {
  if (nodeEnv !== 'production') return []
  return DEFAULT_ACCOUNT_REQUIRED.filter((name) => notBlank(values[name]) === undefined).map(
    (name) => `Missing environment variable "${name}" (required in production)`,
  )
}

/** `defaultAccountProblems` for this process's environment. */
export function currentDefaultAccountProblems(): string[] {
  // Coreloom Auth holds the accounts, and says who the admin is.
  if (isCoreloomAuthEnabled()) return []
  return defaultAccountProblems(env.get('NODE_ENV'), {
    DEFAULT_ACCOUNT_EMAIL: env.get('DEFAULT_ACCOUNT_EMAIL'),
    DEFAULT_ACCOUNT_PASSWORD: env.get('DEFAULT_ACCOUNT_PASSWORD'),
  })
}

/**
 * The default account these values describe, or null when the email or the password is missing
 * or blank (the same test as `defaultAccountProblems`). The password is kept as typed.
 */
export function defaultAccountFrom(values: DefaultAccountValues): DefaultAccountConfig | null {
  const email = notBlank(values.DEFAULT_ACCOUNT_EMAIL)?.trim().toLowerCase()
  const password = notBlank(values.DEFAULT_ACCOUNT_PASSWORD)
  if (email === undefined || password === undefined) return null
  return { email, password, fullName: values.DEFAULT_ACCOUNT_NAME?.trim() || null }
}

/**
 * The default account as described by the environment, or null when the
 * variables are not set (allowed outside production and in a worker, see
 * `start/env.ts`).
 */
export function defaultAccountConfig(): DefaultAccountConfig | null {
  return defaultAccountFrom({
    DEFAULT_ACCOUNT_EMAIL: env.get('DEFAULT_ACCOUNT_EMAIL'),
    DEFAULT_ACCOUNT_PASSWORD: env.get('DEFAULT_ACCOUNT_PASSWORD'),
    DEFAULT_ACCOUNT_NAME: env.get('DEFAULT_ACCOUNT_NAME'),
  })
}

/**
 * True when this user is the environment-managed default account. Its email
 * and password are owned by the environment, so the account routes refuse to
 * change them and the account cannot be deleted from the app.
 */
export function isDefaultAccount(user: Pick<User, 'email'>): boolean {
  const config = defaultAccountConfig()
  return config !== null && config.email === user.email.toLowerCase()
}

export function isRegistrationEnabled(): boolean {
  return !isCoreloomAuthEnabled() && (env.get('REGISTRATION_ENABLED') ?? false)
}

/**
 * Creates the default account, or brings an existing one back in line with
 * the environment (password, name, verified email). Idempotent: running it on
 * every deploy changes nothing when the environment didn't change.
 */
export async function ensureDefaultAccount(
  config: DefaultAccountConfig,
): Promise<EnsureDefaultAccountResult> {
  if (config.password.length < DEFAULT_ACCOUNT_PASSWORD_MIN_LENGTH) {
    throw new Error(
      `DEFAULT_ACCOUNT_PASSWORD must be at least ${DEFAULT_ACCOUNT_PASSWORD_MIN_LENGTH} characters long`,
    )
  }

  const existing = await User.findBy('email', config.email)
  if (!existing) {
    await User.create({
      email: config.email,
      password: config.password,
      fullName: config.fullName,
      emailVerifiedAt: DateTime.now(),
    })
    return EnsureDefaultAccountResult.Created
  }

  let changed = false
  if (!(await existing.verifyPassword(config.password))) {
    existing.password = config.password
    changed = true
  }
  if (config.fullName !== null && existing.fullName !== config.fullName) {
    existing.fullName = config.fullName
    changed = true
  }
  if (existing.emailVerifiedAt === null) {
    existing.emailVerifiedAt = DateTime.now()
    changed = true
  }

  if (!changed) return EnsureDefaultAccountResult.Unchanged
  await existing.save()
  return EnsureDefaultAccountResult.Updated
}
