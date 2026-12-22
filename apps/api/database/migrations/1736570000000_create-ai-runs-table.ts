import { BaseSchema } from '@adonisjs/lucid/schema'
import { LLM_MODEL_MAX_LENGTH } from '#app/llm/constants/llm'

/**
 * The runs of the owner's model for the Code and Design tabs, each a queued job (`AiRunKind`):
 * who, which project, which provider (never a credential), how far it went and how it ended.
 * `params` holds ids and keys only (module keys, requirement ids).
 */
export default class extends BaseSchema {
  protected tableName = 'ai_runs'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.increments('id')
      table.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table
        .integer('project_id')
        .notNullable()
        .references('id')
        .inTable('projects')
        .onDelete('CASCADE')
      table.string('kind', 64).notNullable()
      table.string('status', 16).notNullable()
      table.string('provider_kind', 64).notNullable()
      table.string('provider_model', LLM_MODEL_MAX_LENGTH).notNullable()
      table.decimal('cap_usd', 10, 4).nullable()
      table.jsonb('params').notNullable().defaultTo('{}')
      table.integer('progress_done').notNullable().defaultTo(0)
      table.integer('progress_total').notNullable().defaultTo(0)
      table.string('outcome', 64).nullable()
      table.timestamp('cancel_requested_at').nullable()
      table.timestamp('started_at').nullable()
      table.timestamp('ended_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.index(['project_id', 'kind', 'created_at'])
    })
    // ponytail: one active run per project whatever the kind, since both kinds hold the project's
    // one review session; give it a `lane` column when a kind that needs no sandbox joins.
    this.schema.raw(
      "create unique index ai_runs_one_active_per_project on ai_runs (project_id) where status in ('queued', 'running')",
    )
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
