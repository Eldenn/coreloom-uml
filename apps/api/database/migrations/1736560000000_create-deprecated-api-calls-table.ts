import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Calls to deprecated surfaces (`DeprecatedSurface`: the conformance route and its two MCP tools),
 * one row per account and surface: how many, and the last one. No content of a call is kept: no
 * project, no argument, no token. The owner reads their own rows; the instance's latest
 * `last_called_at` tells whether a surface fell quiet before it is removed.
 */
export default class extends BaseSchema {
  protected tableName = 'deprecated_api_calls'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.increments('id')
      table.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.string('surface', 64).notNullable()
      table.bigInteger('calls').notNullable().defaultTo(0)
      table.timestamp('last_called_at').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['user_id', 'surface'])
      table.index(['surface', 'last_called_at'])
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
