import { BaseModel, column, hasMany } from '@adonisjs/lucid/orm'
import type { HasMany } from '@adonisjs/lucid/types/relations'
import type { DateTime } from 'luxon'
import type { RegistryStatus } from '#app/tools/constants/tool'
import ToolVersion from '#app/tools/models/tool-version'

/** One server of the official MCP registry, as the catalog keeps it (see the `tools` migration). */
export default class CatalogTool extends BaseModel {
  static table = 'tools'

  @column({ isPrimary: true })
  declare id: number

  /** The registry's name, such as `io.github.acme/issues`: unique. */
  @column()
  declare registryName: string

  @column()
  declare title: string | null

  @column()
  declare description: string | null

  @column()
  declare websiteUrl: string | null

  @column()
  declare repositoryUrl: string | null

  @column()
  declare registryStatus: RegistryStatus

  /** The version the registry marks as the latest, at the last read. */
  @column()
  declare latestVersion: string

  @column.dateTime()
  declare registryUpdatedAt: DateTime

  /** Taken out by the admin: no version of it can be attached, whatever its review. */
  @column()
  declare blocked: boolean

  @column()
  declare blockedReason: string | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @hasMany(() => ToolVersion, { foreignKey: 'toolId' })
  declare versions: HasMany<typeof ToolVersion>
}
