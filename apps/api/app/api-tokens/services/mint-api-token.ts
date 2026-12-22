import { DbAccessTokensProvider } from '@adonisjs/auth/access_tokens'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  API_TOKEN_HINT_LENGTH,
  API_TOKEN_PREFIX,
  API_TOKEN_TYPE,
  API_TOKENS_PER_USER_MAX,
  type ApiTokenAbility,
} from '#app/api-tokens/constants/api-token'
import ApiToken from '#app/api-tokens/models/api-token'
import User from '#app/users/models/user'

const SECONDS_PER_DAY = 86_400

/** Answered (422) once an account holds `API_TOKENS_PER_USER_MAX` tokens. */
export const TOKEN_LIMIT_REACHED = {
  error: { message: `An account can hold ${API_TOKENS_PER_USER_MAX} API tokens at most.` },
} as const

/** `User.accessTokens` writes outside any transaction: this one writes in the caller's. */
class TokensInTransaction extends DbAccessTokensProvider<typeof User> {
  readonly #trx: TransactionClientContract

  constructor(trx: TransactionClientContract) {
    super({ tokenableModel: User, prefix: API_TOKEN_PREFIX, type: API_TOKEN_TYPE })
    this.#trx = trx
  }

  protected override async getDb() {
    return this.#trx
  }
}

/** Whether the account may hold one more token. */
export async function canHoldAnotherToken(
  user: User,
  client?: TransactionClientContract,
): Promise<boolean> {
  const count = await ApiToken.query({ client })
    .where('userId', user.id)
    .where('type', API_TOKEN_TYPE)
    .count('* as total')
    .firstOrFail()
  return Number(count.$extras.total) < API_TOKENS_PER_USER_MAX
}

/**
 * Creates an API token and answers its secret, which only this call ever sees: the database keeps
 * its hash. Null when the account already holds `API_TOKENS_PER_USER_MAX` tokens.
 */
export async function mintApiToken(
  user: User,
  options: { name: string; abilities: ApiTokenAbility[]; expiresInDays: number | null },
  client?: TransactionClientContract,
): Promise<{ token: ApiToken; secret: string } | null> {
  if (!(await canHoldAnotherToken(user, client))) return null
  const provider = client ? new TokensInTransaction(client) : User.accessTokens
  const created = await provider.create(user, options.abilities, {
    name: options.name,
    expiresIn: options.expiresInDays === null ? undefined : options.expiresInDays * SECONDS_PER_DAY,
  })
  // `value` is set on a freshly created token, and only then.
  const secret = created.value?.release() ?? ''
  const token = await ApiToken.findOrFail(created.identifier, { client })
  token.hint = secret.slice(-API_TOKEN_HINT_LENGTH)
  await token.save()
  return { token, secret }
}
