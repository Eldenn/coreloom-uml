import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { AgentTool } from '@coreloom-uml/catalog'
import type { DateTime } from 'luxon'
import type { ToolVersionStatus } from '#app/tools/constants/tool'

/**
 * One version of a catalog tool: the `AgentTool` the registry's `server.json` becomes (source
 * `registry`, package pinned to that version), or the problem that keeps it from becoming one, and
 * the admin's review. Only an approved version is ever attached.
 */
export default class ToolVersion extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare toolId: number

  @column()
  declare version: string

  @column({ prepare: (value: unknown) => (value === null ? null : JSON.stringify(value)) })
  declare definition: AgentTool | null

  @column()
  declare problem: string | null

  @column()
  declare status: ToolVersionStatus

  @column()
  declare reviewReason: string | null

  @column()
  declare reviewedBy: number | null

  @column.dateTime()
  declare reviewedAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
