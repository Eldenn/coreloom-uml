import { isAdmin } from '#app/auth/services/admin'
import { isCoreloomAuthEnabled } from '#app/auth/services/coreloom-auth'
import { isDefaultAccount } from '#app/auth/services/default-account'
import type User from '#app/users/models/user'

/**
 * JSON-serialized shape of a user, as sent to clients. This is the single
 * source of truth for the public user shape: the Tuyau client infers its
 * `User` type from controller responses that return `serializeUser(...)`,
 * so `DateTime` columns must be narrowed to their wire type (ISO string)
 * here rather than leaked as Luxon objects.
 */
export type UserOutput = {
  id: number
  fullName: string | null
  email: string
  emailVerifiedAt: string | null
  /**
   * Relative API path to the user's avatar bytes (`/account/avatar`), or null.
   * A stable path rather than a signed URL keeps this serializer synchronous —
   * the web client prefixes it with the API base URL. The bytes are served by
   * the authenticated `account.avatar_show` route.
   */
  avatarUrl: string | null
  /**
   * True for the default account, whose email and password come from the
   * environment: the app hides the forms that would change them.
   */
  managedByEnvironment: boolean
  /** The instance's admin: the only one who edits feature flags. */
  isAdmin: boolean
}

export function serializeUser(user: User): UserOutput {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    emailVerifiedAt: user.emailVerifiedAt?.toISO() ?? null,
    avatarUrl: user.avatarKey ? '/account/avatar' : null,
    managedByEnvironment: !isCoreloomAuthEnabled() && isDefaultAccount(user),
    isAdmin: isAdmin(user),
  }
}
