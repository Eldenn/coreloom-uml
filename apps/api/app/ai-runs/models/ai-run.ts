import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'
import type { AiRunKind, AiRunOutcome, AiRunStatus } from '#app/ai-runs/constants/ai-runs'
import { usdColumn } from '#app/convention-evals/models/usd-column'
import type { ProviderKind } from '#app/llm-connections/constants/llm-connections'

/**
 * A run of the owner's model as a job (`AiRunKind`): its provider (never a credential), its
 * params (ids and keys only), how far it went and how it ended. Written by `services/ai-runs.ts`.
 */
export default class AiRun extends BaseModel {
  static table = 'ai_runs'

  @column({ isPrimary: true })
  declare id: number

  @column()
  declare userId: number

  @column()
  declare projectId: number

  @column()
  declare kind: AiRunKind

  @column()
  declare status: AiRunStatus

  @column()
  declare providerKind: ProviderKind

  @column()
  declare providerModel: string

  @column(usdColumn)
  declare capUsd: number | null

  @column({ prepare: (value: Record<string, unknown>) => JSON.stringify(value) })
  declare params: Record<string, unknown>

  @column()
  declare progressDone: number

  @column()
  declare progressTotal: number

  @column()
  declare outcome: AiRunOutcome | null

  @column.dateTime()
  declare cancelRequestedAt: DateTime | null

  @column.dateTime()
  declare startedAt: DateTime | null

  @column.dateTime()
  declare endedAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
