import { BaseModel, column } from '@adonisjs/lucid/orm'
import { normalizeGraph, type Role, type Team, type WorkflowGraph } from '@coreloom-uml/catalog'
import type { DateTime } from 'luxon'

/** A workflow an account keeps to start others from: copied into a configuration, never linked. */
export default class WorkflowTemplate extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare userId: number

  @column()
  declare name: string

  /** When to use it. */
  @column()
  declare description: string

  /** Names no tool: the tools are a configuration's own. */
  @column({ prepare: (value: unknown) => JSON.stringify(value), consume: normalizeGraph })
  declare graph: WorkflowGraph

  /** The whole roles its steps name, and those of its teams, as they were when it was made. */
  @column({ prepare: (value: unknown) => JSON.stringify(value) })
  declare roles: Role[]

  /** The complete teams its steps name. */
  @column({ prepare: (value: unknown) => JSON.stringify(value) })
  declare teams: Team[]

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
