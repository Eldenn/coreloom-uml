import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'
import { usdColumn } from '#app/convention-evals/models/usd-column'

/** A `bigint` column: Postgres answers it as a string. */
const count = { consume: (value: unknown) => Number(value ?? 0) }
const nullableCount = {
  consume: (value: unknown) => (value === null || value === undefined ? null : Number(value)),
}

/**
 * A requirement review session: one map read at its commit with the owner's provider, its one
 * sandbox (null once killed or gone) and what it spent against its cap. Its state lives here, in
 * Postgres, never in a process's memory. No credential, never source code.
 */
export default class RequirementReview extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare projectId: number

  @column()
  declare userId: number

  @column()
  declare codeMapId: number | null

  @column()
  declare repositoryUrl: string

  @column()
  declare commit: string

  @column()
  declare providerKind: string

  @column()
  declare providerModel: string

  /** The cap in US dollars for a priced provider; null for one capped in tokens. */
  @column(usdColumn)
  declare capUsd: number | null

  /** The cap in tokens for a provider with no price table; null for a priced one. */
  @column(nullableCount)
  declare capTokens: number | null

  @column(usdColumn)
  declare spentUsd: number

  @column(count)
  declare inputTokens: number

  @column(count)
  declare cachedInputTokens: number

  @column(count)
  declare cacheWriteTokens: number

  @column(count)
  declare outputTokens: number

  /** Verdict calls: settled ones, plus one under way. */
  @column()
  declare calls: number

  /** Rule passes (`RULE_PASS_LIMITS.modulesPerReview` at most): settled, plus one under way. */
  @column()
  declare rulePasses: number

  /** The run this session belongs to (`ai_runs`); null for a session the browser opened. */
  @column()
  declare aiRunId: number | null

  @column()
  declare sandboxId: string | null

  @column.dateTime()
  declare sandboxUsedAt: DateTime | null

  @column.dateTime()
  declare endedAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
