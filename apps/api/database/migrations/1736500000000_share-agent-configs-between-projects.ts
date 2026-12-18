import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Agent conventions may serve several projects: the link moves to the project, which still has at
 * most one, and each generation names the project whose architecture it holds (null outside any).
 * Deleting a project no longer deletes the conventions, only the generations made for it.
 *
 * Rolling back keeps the link of the project with the lowest id, and deletes the generations of
 * the others: the older code serves the newest generation whatever its project.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('projects', (table) => {
      table
        .integer('agent_config_id')
        .nullable()
        .index()
        .references('id')
        .inTable('agent_configs')
        .onDelete('SET NULL')
    })
    this.schema.raw(
      `UPDATE projects SET agent_config_id = agent_configs.id
       FROM agent_configs WHERE agent_configs.project_id = projects.id`,
    )
    this.schema.alterTable('agent_config_generations', (table) => {
      table
        .integer('project_id')
        .nullable()
        .references('id')
        .inTable('projects')
        .onDelete('CASCADE')
      table.index(['agent_config_id', 'project_id', 'id'])
      table.index('project_id')
    })
    this.schema.raw(
      `UPDATE agent_config_generations SET project_id = agent_configs.project_id
       FROM agent_configs WHERE agent_configs.id = agent_config_generations.agent_config_id`,
    )
    this.schema.alterTable('agent_configs', (table) => {
      table.dropColumn('project_id')
    })
  }

  async down() {
    this.schema.alterTable('agent_configs', (table) => {
      table
        .integer('project_id')
        .nullable()
        .unique()
        .references('id')
        .inTable('projects')
        .onDelete('CASCADE')
    })
    this.schema.raw(
      `UPDATE agent_configs SET project_id =
         (SELECT MIN(id) FROM projects WHERE projects.agent_config_id = agent_configs.id)`,
    )
    this.schema.raw(
      `DELETE FROM agent_config_generations USING agent_configs
       WHERE agent_configs.id = agent_config_generations.agent_config_id
         AND agent_config_generations.project_id IS DISTINCT FROM agent_configs.project_id`,
    )
    this.schema.alterTable('agent_config_generations', (table) => {
      table.dropIndex(['agent_config_id', 'project_id', 'id'])
      table.dropColumn('project_id')
    })
    this.schema.alterTable('projects', (table) => {
      table.dropColumn('agent_config_id')
    })
  }
}
