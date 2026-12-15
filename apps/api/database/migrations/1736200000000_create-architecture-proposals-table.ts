import { BaseSchema } from '@adonisjs/lucid/schema'
import { MODEL_CHANGE_LIMITS } from '@coreloom-uml/uml'
import {
  PROPOSAL_COLUMN_LENGTHS,
  PROPOSAL_LIMITS,
} from '#app/architecture-proposals/constants/proposal'

/**
 * Proposals of changes to a project's architecture model, sent by a coding agent (MCP) or by the
 * drift computed at a ready code map, each reviewed operation by operation by the owner. A
 * proposal goes with its project; its token or code maps going away leave it (`SET NULL`): the
 * token's name stays as `agent_label`.
 */
export default class extends BaseSchema {
  protected tableName = 'architecture_proposals'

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
      table.string('origin', PROPOSAL_COLUMN_LENGTHS.origin).notNullable()
      table.string('status', PROPOSAL_COLUMN_LENGTHS.status).notNullable()
      table.string('summary', MODEL_CHANGE_LIMITS.summary).notNullable()
      table
        .integer('api_token_id')
        .nullable()
        .references('id')
        .inTable('auth_access_tokens')
        .onDelete('SET NULL')
      table.string('agent_label', PROPOSAL_LIMITS.agentLabel).nullable()
      table
        .integer('code_map_id')
        .nullable()
        .references('id')
        .inTable('code_maps')
        .onDelete('SET NULL')
      table
        .integer('base_code_map_id')
        .nullable()
        .references('id')
        .inTable('code_maps')
        .onDelete('SET NULL')
      table.string('branch', PROPOSAL_LIMITS.branch).nullable()
      table.string('commit_sha', PROPOSAL_LIMITS.commitSha).nullable()
      /** The project's model revision when the proposal was stored, null for an empty model. */
      table.bigInteger('model_revision').nullable()
      table.timestamp('settled_at', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.timestamp('updated_at', { useTz: true }).notNullable()
      table.index(['project_id', 'status'])
      table.index('user_id')
      table.index('api_token_id')
      table.index('code_map_id')
      table.index('base_code_map_id')
      // The target of the composite foreign key of `architecture_proposal_items`.
      table.unique(['project_id', 'id'], {
        indexName: 'architecture_proposals_project_id_id_unique',
      })
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
