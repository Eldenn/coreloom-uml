import { BaseSchema } from '@adonisjs/lucid/schema'
import { WORKFLOW_LIMITS } from '@coreloom-uml/catalog'

/** Workflow templates of an account: each a whole copy, with the agents its steps name. */
export default class extends BaseSchema {
  protected tableName = 'workflow_templates'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.increments('id').notNullable()
      table
        .integer('user_id')
        .notNullable()
        .references('id')
        .inTable('users')
        .onDelete('CASCADE')
        .index()
      table.string('name', WORKFLOW_LIMITS.name).notNullable()
      table.string('description', WORKFLOW_LIMITS.description).notNullable()
      table.jsonb('graph').notNullable()
      table.jsonb('roles').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
