import { BaseSchema } from '@adonisjs/lucid/schema'
import { WORKFLOW_LIMITS } from '@coreloom-uml/catalog'

/** Workflows: the steps coding agents follow, drawn by the owner, each rendered as a skill. */
export default class extends BaseSchema {
  protected tableName = 'agent_config_workflows'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.increments('id').notNullable()
      table
        .integer('agent_config_id')
        .notNullable()
        .references('id')
        .inTable('agent_configs')
        .onDelete('CASCADE')
      table.string('slug', WORKFLOW_LIMITS.slug).notNullable()
      table.string('name', WORKFLOW_LIMITS.name).notNullable()
      table.string('description', WORKFLOW_LIMITS.description).notNullable()
      table.jsonb('graph').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['agent_config_id', 'slug'])
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
