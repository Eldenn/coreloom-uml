import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * How many times a webhook delivery was handed to the queue: 1 when an event or a Test queued
 * it, one more at each Resend, 0 when it was never queued (`account_busy`). Each send is its own
 * job (`webhook-delivery-<id>-<send>`), and a job writes the row only while `sends` is still its
 * own, so a job left in the queue by an earlier send never writes over a later one.
 */
export default class extends BaseSchema {
  protected tableName = 'webhook_deliveries'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.integer('sends').notNullable().defaultTo(0)
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('sends')
    })
  }
}
