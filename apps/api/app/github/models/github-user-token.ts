import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'

/** Postgres answers `bigint` as a string; GitHub's ids fit a JS number. */
const bigint = { consume: (value: string | number) => Number(value) }
const nullableBigint = {
  consume: (value: string | number | null) => (value === null ? null : Number(value)),
}

/** An owner's GitHub authorization for their agents (see the `github_user_tokens` migration). */
export default class GithubUserToken extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare userId: number

  /** The GitHub App it was obtained through; null when written before this was kept. */
  @column(nullableBigint)
  declare appId: number | null

  @column(bigint)
  declare githubUserId: number

  @column()
  declare githubLogin: string

  /** Only `github-user-token.ts` (services) seals or opens it. */
  @column({ serializeAs: null })
  declare sealedTokens: string

  /** Raised by every write (see the migration). */
  @column()
  declare version: number

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
