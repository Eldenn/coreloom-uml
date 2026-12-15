import { BaseModel, belongsTo, column, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import type { DateTime } from 'luxon'
import type { ArchitectureOrigin } from '#app/architectures/constants/origin'
import type { ArchitectureVisibility } from '#app/architectures/constants/visibility'
import Diagram from '#app/diagrams/models/diagram'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'

/**
 * A software architecture: a titled set of UML diagrams (its views), owned by
 * one user and held by one of their projects, or by none.
 */
export default class Architecture extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare userId: number

  /** One of the owner's projects, or null for an architecture outside any project. */
  @column()
  declare projectId: number | null

  @column()
  declare title: string

  @column()
  declare description: string | null

  @column()
  declare visibility: ArchitectureVisibility

  @column({ serializeAs: null })
  declare shareToken: string | null

  /** Encrypted with the `encryption` service; read through the sharing service only. */
  @column({ serializeAs: null })
  declare accessCode: string | null

  @column({ serializeAs: null })
  declare accessVersion: number

  /** `code` for the architecture generated from the project's code map; null otherwise. */
  @column()
  declare generatedFrom: ArchitectureOrigin | null

  /**
   * When its views were linked to the project's architecture model; null while they are not (see
   * `app/model/services/linked-views.ts`).
   */
  @column.dateTime()
  declare modelLinkedAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @belongsTo(() => User)
  declare user: BelongsTo<typeof User>

  @belongsTo(() => Project)
  declare project: BelongsTo<typeof Project>

  @hasMany(() => Diagram)
  declare diagrams: HasMany<typeof Diagram>
}
