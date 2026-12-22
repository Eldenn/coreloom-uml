import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'
import type { DeprecatedSurface } from '#app/deprecated-calls/constants/deprecated-surface'

/** How often an account called a deprecated surface, and when last. No content of a call. */
export default class DeprecatedApiCall extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare userId: number

  @column()
  declare surface: DeprecatedSurface

  /** A bigint: read as a string by the driver, turned into a number here. */
  @column({ consume: (value: string | number) => Number(value) })
  declare calls: number

  @column.dateTime()
  declare lastCalledAt: DateTime

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
