import { isCoreloomAuthEnabled } from '#app/auth/services/coreloom-auth'
import { defaultAccountConfig, isDefaultAccount } from '#app/auth/services/default-account'
import { PgErrorCode } from '#app/shared/database/pg-error'
import type User from '#app/users/models/user'

/** The one who manages the instance: feature flags, catalogs, the GitHub App. */
export function isAdmin(user: Pick<User, 'email' | 'isAdmin'>): boolean {
  // With Coreloom Auth, an email is not a proof: it can change hands.
  return isCoreloomAuthEnabled() ? user.isAdmin : isDefaultAccount(user)
}

/**
 * With Coreloom Auth, makes the instance's admin of the first person who signs in. An instance that
 * already had a default account keeps it as its admin, once its owner has signed in.
 */
export async function claimAdmin(user: User): Promise<void> {
  if (user.isAdmin) return
  if (defaultAccountConfig() !== null) {
    if (!isDefaultAccount(user) || user.emailVerifiedAt === null) return
  }
  try {
    await user.merge({ isAdmin: true }).save()
  } catch (error) {
    // `users_one_admin`: there is already one.
    if (
      !(error instanceof Error && 'code' in error && error.code === PgErrorCode.UniqueViolation)
    ) {
      throw error
    }
    await user.refresh()
  }
}
