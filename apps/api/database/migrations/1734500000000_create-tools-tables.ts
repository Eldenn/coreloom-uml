import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The tool catalog: one row per server of the official MCP registry (`tools`), the versions read
 * from it with the tool each becomes and the admin's review (`tool_versions`), and every read of
 * the registry (`tool_registry_reads`), whose last complete one tells the next where to start. A
 * configuration's tool keeps the catalog version it was attached from.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('tools', (table) => {
      table.increments('id').notNullable()
      table.string('registry_name', 200).notNullable().unique()
      table.string('title', 200).nullable()
      table.text('description').nullable()
      table.text('website_url').nullable()
      table.text('repository_url').nullable()
      table.string('registry_status', 20).notNullable()
      table.string('latest_version', 100).notNullable()
      table.timestamp('registry_updated_at').notNullable()
      table.boolean('blocked').notNullable().defaultTo(false)
      table.text('blocked_reason').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })

    this.schema.createTable('tool_versions', (table) => {
      table.increments('id').notNullable()
      table.integer('tool_id').notNullable().references('id').inTable('tools').onDelete('CASCADE')
      table.string('version', 100).notNullable()
      /** The `AgentTool` it becomes, or null with the `problem` that keeps it from being one. */
      table.jsonb('definition').nullable()
      table.text('problem').nullable()
      table.string('status', 20).notNullable()
      table.text('review_reason').nullable()
      table.integer('reviewed_by').nullable().references('id').inTable('users').onDelete('SET NULL')
      table.timestamp('reviewed_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['tool_id', 'version'])
      table.index(['status'])
    })

    this.schema.createTable('tool_registry_reads', (table) => {
      table.increments('id').notNullable()
      table.timestamp('started_at').notNullable()
      table.timestamp('finished_at').nullable()
      /** The changes asked for since then, or null for a read of the whole registry. */
      table.timestamp('since').nullable()
      table.boolean('complete').notNullable().defaultTo(false)
      table.jsonb('report').nullable()
      table.text('error').nullable()
    })

    this.schema.alterTable('agent_config_tools', (table) => {
      table.string('registry_name', 200).nullable()
      table.string('registry_version', 100).nullable()
    })
  }

  async down() {
    this.schema.alterTable('agent_config_tools', (table) => {
      table.dropColumn('registry_name')
      table.dropColumn('registry_version')
    })
    this.schema.dropTable('tool_registry_reads')
    this.schema.dropTable('tool_versions')
    this.schema.dropTable('tools')
  }
}
