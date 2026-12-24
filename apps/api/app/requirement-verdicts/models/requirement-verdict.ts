import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { RequirementVerdictValue, VerdictEvidence } from '@coreloom-uml/llm'
import type { DateTime } from 'luxon'
import type { RequirementVerdictResolution } from '#app/requirement-verdicts/constants/requirement-reviews'

const json = { prepare: (value: unknown) => JSON.stringify(value) }

/** A node a verdict read, by code key, with its content hash in the map read (keyed per project). */
export type ReadNode = { codeKey: string; contentHash: string | null }

/**
 * The current verdict on one requirement: what the owner's model answered from the source of the
 * linked code, read at `commit`. Evidence is a pointer (path and lines), the comment holds no
 * quote of the source; `read_nodes` tells, on a new map, whether the code it read changed.
 */
export default class RequirementVerdict extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare projectId: number

  @column()
  declare userId: number

  @column()
  declare requirementId: number

  @column()
  declare reviewId: number | null

  @column()
  declare codeMapId: number | null

  @column()
  declare repositoryUrl: string

  @column()
  declare commit: string

  @column()
  declare verdict: RequirementVerdictValue

  @column()
  declare comment: string

  @column(json)
  declare missing: string[]

  @column(json)
  declare evidence: VerdictEvidence[]

  @column(json)
  declare readNodes: ReadNode[]

  @column()
  declare providerKind: string

  @column()
  declare providerModel: string

  @column()
  declare resolution: RequirementVerdictResolution

  /**
   * Judge it again: the code it read changed in a newer map (or cannot be told unchanged), or the
   * requirement's statement, measure or confirmed links changed since.
   */
  @column.dateTime()
  declare staleAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
