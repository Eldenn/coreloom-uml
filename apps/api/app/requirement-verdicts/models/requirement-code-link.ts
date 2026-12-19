import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'
import type {
  RequirementLinkOrigin,
  RequirementLinkState,
} from '#app/requirement-verdicts/constants/requirement-code-links'

/**
 * A node of the code graph where a requirement lives, by code key: proposed by the owner's model
 * from the graph's structure, confirmed or dismissed by the owner. Never a line, never a map.
 */
export default class RequirementCodeLink extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare projectId: number

  @column()
  declare userId: number

  @column()
  declare requirementId: number

  @column()
  declare codeKey: string

  @column()
  declare state: RequirementLinkState

  /** The node is in no newer map than the one it was linked on; null once it is back. */
  @column.dateTime()
  declare orphanedAt: DateTime | null

  /** The commit of the map a proposal was made on. */
  @column()
  declare proposedCommit: string | null

  @column()
  declare origin: RequirementLinkOrigin

  /** The provider kind and model that proposed it (null for a link the owner made); never a key. */
  @column()
  declare providerKind: string | null

  @column()
  declare providerModel: string | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
