import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The rules a run found in a module's code, kept until the owner accepts one (it becomes a
 * requirement) or deletes it. Evidence as path and lines at `commit`, code keys of the map:
 * never source code.
 */
export default class extends BaseSchema {
  protected tableName = 'code_rule_proposals'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.increments('id')
      table
        .integer('project_id')
        .notNullable()
        .references('id')
        .inTable('projects')
        .onDelete('CASCADE')
      table.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.integer('ai_run_id').nullable().references('id').inTable('ai_runs').onDelete('SET NULL')
      table.text('module_key').notNullable()
      table.text('statement').notNullable()
      table.string('category', 32).notNullable()
      table.string('priority', 16).notNullable()
      table.jsonb('evidence').notNullable()
      table.jsonb('code_keys').notNullable()
      table.string('commit', 64).notNullable()
      table.text('repository_url').notNullable()
      table.timestamp('created_at').notNullable()
      table.index(['project_id'])
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
