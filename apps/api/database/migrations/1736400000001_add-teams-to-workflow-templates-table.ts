import { BaseSchema } from '@adonisjs/lucid/schema'

/** The teams a template's steps name, next to its roles. */
export default class extends BaseSchema {
  protected tableName = 'workflow_templates'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.jsonb('teams').notNullable().defaultTo('[]')
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('teams')
    })
  }
}
