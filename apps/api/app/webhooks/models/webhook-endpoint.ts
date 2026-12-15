import { BaseModel, belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import type { DateTime } from 'luxon'
import Project from '#app/projects/models/project'
import type { WebhookSubscribableEvent } from '#app/webhooks/constants/webhooks'

/**
 * A URL of a project that is told about the events it subscribed to. Its secret signs every
 * delivery; it is sealed (`sealedSecret`) and only `services/webhook-secrets.ts` opens it.
 */
export default class WebhookEndpoint extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare projectId: number

  @column()
  declare userId: number

  @column()
  declare url: string

  @column({ prepare: (value: WebhookSubscribableEvent[]) => JSON.stringify(value) })
  declare events: WebhookSubscribableEvent[]

  /** The secret, sealed by the `webhookSecrets` encrypter for this endpoint and its owner. */
  @column({ serializeAs: null })
  declare sealedSecret: string

  @column()
  declare active: boolean

  /** Deliveries in a row that ended failed; a delivered one sets it back to 0. */
  @column()
  declare consecutiveFailures: number

  /** When it stopped being active (by the owner, or after too many failures in a row). */
  @column.dateTime()
  declare disabledAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @belongsTo(() => Project)
  declare project: BelongsTo<typeof Project>
}
