import { BaseModel, belongsTo, column, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import type { DateTime } from 'luxon'
import AgentConfig from '#app/agent-configs/models/agent-config'
import Architecture from '#app/architectures/models/architecture'
import CodeMap from '#app/code-maps/models/code-map'
import Decision from '#app/decisions/models/decision'
import ModelElement from '#app/model/models/model-element'
import Requirement from '#app/requirements/models/requirement'
import User from '#app/users/models/user'

/**
 * A project: the container of one piece of design work, owned by one user.
 * It holds the project's artifacts: architectures (sets of UML diagrams), code maps (the structure of its code), requirements,
 * decisions and the elements of its architecture model. It follows at most one agent configuration,
 * which other projects may follow too. A new kind of artifact gets its own table
 * with a `project_id` and a relation here.
 */
export default class Project extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare userId: number

  @column()
  declare name: string

  @column()
  declare description: string | null

  /** The agent conventions it follows. Written by `agent-config-writes.ts` only. */
  @column()
  declare agentConfigId: number | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @belongsTo(() => User)
  declare user: BelongsTo<typeof User>

  @hasMany(() => Architecture)
  declare architectures: HasMany<typeof Architecture>

  @belongsTo(() => AgentConfig)
  declare agentConfig: BelongsTo<typeof AgentConfig>

  @hasMany(() => CodeMap)
  declare codeMaps: HasMany<typeof CodeMap>

  @hasMany(() => Requirement)
  declare requirements: HasMany<typeof Requirement>

  @hasMany(() => Decision)
  declare decisions: HasMany<typeof Decision>

  @hasMany(() => ModelElement)
  declare modelElements: HasMany<typeof ModelElement>
}
