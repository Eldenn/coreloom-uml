import { BaseSchema } from '@adonisjs/lucid/schema'
import { TOOL_NAME_MAX_LENGTH, TOOL_SLUG_MAX_LENGTH } from '@coreloom-uml/catalog'

/**
 * Tools of a configuration (MCP servers and HTTP APIs, one slug each, frozen in its generations)
 * and the values their variables take, sealed by the `agentSecrets` encrypter.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('agent_config_tools', (table) => {
      table.increments('id').notNullable()
      table
        .integer('agent_config_id')
        .notNullable()
        .references('id')
        .inTable('agent_configs')
        .onDelete('CASCADE')
      table.index('agent_config_id')
      table.string('slug', TOOL_SLUG_MAX_LENGTH).notNullable()
      table.string('name', TOOL_NAME_MAX_LENGTH).notNullable()
      table.string('kind', 20).notNullable()
      table.string('source', 20).notNullable()
      table.text('instructions').nullable()
      table.jsonb('env').notNullable()
      table.jsonb('headers').notNullable()
      table.jsonb('package').nullable()
      table.text('command').nullable()
      table.jsonb('args').notNullable()
      table.text('url').nullable()
      table.text('openapi_url').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['agent_config_id', 'slug'])
    })

    this.schema.createTable('agent_config_tool_values', (table) => {
      table.increments('id').notNullable()
      table
        .integer('agent_config_tool_id')
        .notNullable()
        .references('id')
        .inTable('agent_config_tools')
        .onDelete('CASCADE')
      table.string('name', 100).notNullable()
      table.text('sealed_value').notNullable()
      table.string('value_hint', 4).notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['agent_config_tool_id', 'name'])
    })
  }

  async down() {
    this.schema.dropTable('agent_config_tool_values')
    this.schema.dropTable('agent_config_tools')
  }
}
