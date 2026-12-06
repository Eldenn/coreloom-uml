import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The tools a role may use, as the slugs of its configuration's tools; `null`, as for every role
 * stored before, means all of them.
 */
export default class extends BaseSchema {
  protected tableName = 'agent_config_roles'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.jsonb('tools').nullable()
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('tools')
    })
  }
}
