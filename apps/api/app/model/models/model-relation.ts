import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { ModelRelationInteraction } from '@coreloom-uml/uml'
import type { DateTime } from 'luxon'

/**
 * A relation between two elements of the same project's model, identified by its ends and its
 * label. Written only through `app/model/services/model-writes.ts`.
 */
export default class ModelRelation extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare projectId: number

  @column()
  declare userId: number

  @column()
  declare fromId: number

  @column()
  declare toId: number

  /** `''` when the relation has none. */
  @column()
  declare label: string

  @column()
  declare technology: string | null

  @column()
  declare interaction: ModelRelationInteraction | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
