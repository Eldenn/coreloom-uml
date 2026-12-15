import { BaseModel, belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import type { DateTime } from 'luxon'
import type {
  WebhookDeliveryStatus,
  WebhookEvent,
  WebhookFailure,
} from '#app/webhooks/constants/webhooks'
import WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'

/**
 * One event sent to one endpoint: the body (ids, counts, enums and a link), how its attempts went,
 * never the answer. `uuid` is its `X-Coreloom-Delivery`, kept when it is resent.
 */
export default class WebhookDelivery extends BaseModel {
  static table = 'webhook_deliveries'

  @column({ isPrimary: true })
  declare id: number

  @column()
  declare webhookEndpointId: number

  @column()
  declare uuid: string

  @column()
  declare event: WebhookEvent

  /** The JSON sent, byte for byte: each attempt signs these bytes. */
  @column()
  declare body: string

  @column()
  declare status: WebhookDeliveryStatus

  /** Why the last attempt failed; null once delivered or before any attempt. */
  @column()
  declare failure: WebhookFailure | null

  @column()
  declare attempts: number

  /**
   * How many times it was handed to the queue (0 when never queued). The job of send `n` is
   * `webhook-delivery-<id>-<n>` and writes the row only while this is still `n`.
   */
  @column()
  declare sends: number

  @column()
  declare lastStatusCode: number | null

  @column()
  declare durationMs: number | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @belongsTo(() => WebhookEndpoint)
  declare endpoint: BelongsTo<typeof WebhookEndpoint>
}
