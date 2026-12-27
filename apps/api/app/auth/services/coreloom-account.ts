import { randomBytes } from 'node:crypto'
import { AccountConflict, findOrCreateAccount, type Identity } from '@coreloom-auth/adonis'
import { DateTime } from 'luxon'
import { claimAdmin } from '#app/auth/services/admin'
import User from '#app/users/models/user'

/**
 * The account of someone Coreloom Auth vouches for. An account from before is theirs when both
 * sides checked its email. Coreloom Auth keeps the email up to date, and the name is only a
 * beginning: people change it here.
 */
export async function coreloomAccount(identity: Identity): Promise<User> {
  if (identity.email === null) throw new Error('This Coreloom account has no email')
  const email = identity.email.toLowerCase()

  const account = await findOrCreateAccount(
    User,
    { ...identity, email },
    {
      create: (created) => {
        created.fullName = identity.name
        // Nobody knows it: the password sign-in stays closed for this account.
        created.password = randomBytes(48).toString('base64url')
      },
      mayLink: (older) => older.emailVerifiedAt !== null,
    },
  )

  if (account.email !== email) {
    if (await User.findBy('email', email)) throw new AccountConflict()
    account.email = email
    account.emailVerifiedAt = null
  }
  if (identity.emailVerified) account.emailVerifiedAt ??= DateTime.now()
  await account.save()
  await claimAdmin(account)
  return account
}
