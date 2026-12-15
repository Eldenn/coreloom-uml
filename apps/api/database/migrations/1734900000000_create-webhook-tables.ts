import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Outbound webhooks of a project: the URLs the owner registered (`webhook_endpoints`, the secret
 * sealed by the `webhookSecrets` encrypter) and each call made to them (`webhook_deliveries`, the
 * body sent, never the answer), kept 30 days.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('webhook_endpoints', (table) => {
      table.increments('id')
      table
        .integer('project_id')
        .notNullable()
        .references('id')
        .inTable('projects')
        .onDelete('CASCADE')
      table.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.text('url').notNullable()
      table.jsonb('events').notNullable()
      table.text('sealed_secret').notNullable()
      table.boolean('active').notNullable().defaultTo(true)
      table.integer('consecutive_failures').notNullable().defaultTo(0)
      table.timestamp('disabled_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.index('project_id')
    })

    this.schema.createTable('webhook_deliveries', (table) => {
      table.increments('id')
      table
        .integer('webhook_endpoint_id')
        .notNullable()
        .references('id')
        .inTable('webhook_endpoints')
        .onDelete('CASCADE')
      table.uuid('uuid').notNullable().unique()
      table.string('event', 40).notNullable()
      table.text('body').notNullable()
      table.string('status', 20).notNullable()
      table.string('failure', 40).nullable()
      table.integer('attempts').notNullable().defaultTo(0)
      table.integer('last_status_code').nullable()
      table.integer('duration_ms').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.index(['webhook_endpoint_id', 'id'])
      table.index('created_at')
    })
  }

  async down() {
    this.schema.dropTable('webhook_deliveries')
    this.schema.dropTable('webhook_endpoints')
  }
}
