import { BaseSchema } from '@adonisjs/lucid/schema'
import { TEAM_LIMITS } from '@coreloom-uml/catalog'

/** Teams of agents: a role belongs to one at most, and one of them leads it. */
export default class extends BaseSchema {
  protected tableName = 'agent_config_teams'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.increments('id').notNullable()
      table
        .integer('agent_config_id')
        .notNullable()
        .references('id')
        .inTable('agent_configs')
        .onDelete('CASCADE')
      table.string('slug', TEAM_LIMITS.slug).notNullable()
      table.string('name', TEAM_LIMITS.name).notNullable()
      table.string('purpose', TEAM_LIMITS.purpose).notNullable()
      table.string('mode', 20).notNullable()
      /** Null once that role is deleted: the team is then incomplete. */
      table
        .integer('lead_role_id')
        .nullable()
        .unique()
        .references('id')
        .inTable('agent_config_roles')
        .onDelete('SET NULL')
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['agent_config_id', 'slug'])
    })
    this.schema.alterTable('agent_config_roles', (table) => {
      /** Its lead's too. */
      table
        .integer('team_id')
        .nullable()
        .index()
        .references('id')
        .inTable(this.tableName)
        .onDelete('SET NULL')
    })
    this.schema.alterTable('agent_configs', (table) => {
      /** The role the main session takes. */
      table
        .integer('head_role_id')
        .nullable()
        .references('id')
        .inTable('agent_config_roles')
        .onDelete('SET NULL')
    })
  }

  async down() {
    this.schema.alterTable('agent_configs', (table) => {
      table.dropColumn('head_role_id')
    })
    this.schema.alterTable('agent_config_roles', (table) => {
      table.dropColumn('team_id')
    })
    this.schema.dropTable(this.tableName)
  }
}
