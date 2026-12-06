import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'

/**
 * The value one variable of a tool takes, sealed by the `agentSecrets` encrypter and bound to the
 * tool, the variable and the owner (`agent-tool-secrets.ts`, the only code that seals or opens
 * it). Never serialized, returned, logged or rendered into a file.
 */
export default class AgentConfigToolValue extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare agentConfigToolId: number

  /** The variable, one of the tool's `env`. */
  @column()
  declare name: string

  @column({ serializeAs: null })
  declare sealedValue: string

  /** The last four characters of the value, plain: what the screen shows (`…abcd`). */
  @column()
  declare valueHint: string

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
