import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'
import type {
  RequirementCategory,
  RequirementPriority,
} from '#app/requirements/constants/requirement'

const json = { prepare: (value: unknown) => JSON.stringify(value) }

export type CodeRuleEvidence = { path: string; fromLine: number; toLine: number }

/**
 * A rule a run found in a module's code, waiting for the owner to accept it (it becomes a
 * requirement) or delete it. Written by `services/code-rule-proposals.ts` only. Never source code.
 */
export default class CodeRuleProposal extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare projectId: number

  @column()
  declare userId: number

  @column()
  declare aiRunId: number | null

  @column()
  declare moduleKey: string

  @column()
  declare statement: string

  @column()
  declare category: RequirementCategory

  @column()
  declare priority: RequirementPriority

  @column(json)
  declare evidence: CodeRuleEvidence[]

  @column(json)
  declare codeKeys: string[]

  @column()
  declare commit: string

  @column()
  declare repositoryUrl: string

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime
}
