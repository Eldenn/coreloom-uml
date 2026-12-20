import { BaseSchema } from '@adonisjs/lucid/schema'
import { CODE_MAP_LIMITS } from '#app/code-maps/constants/code-map'

/**
 * Requirement review sessions and their verdicts. A session (`requirement_reviews`) reads one map
 * at its commit with the owner's provider: it records its one sandbox (`sandbox_id`, null once
 * killed or gone), what it spent (measured tokens, `spent_usd`) and its cap (`cap_usd`, or
 * `cap_tokens` for a provider with no price table), so that neither the session nor the money
 * lives in a process's memory. A verdict (`requirement_verdicts`) is the current one of a
 * requirement (one per requirement, replaced by the next): the verdict, a comment and what is
 * missing (checked to hold no quote of the source), evidence as path and line numbers only, the
 * `contentHash` of each node read (`read_nodes`), the provider kind and model, never a credential
 * and never source code.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('requirement_reviews', (table) => {
      table.increments('id')
      table
        .integer('project_id')
        .notNullable()
        .references('id')
        .inTable('projects')
        .onDelete('CASCADE')
      table.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table
        .integer('code_map_id')
        .nullable()
        .references('id')
        .inTable('code_maps')
        .onDelete('SET NULL')
      table.string('repository_url', CODE_MAP_LIMITS.repositoryUrl).notNullable()
      table.string('commit', 64).notNullable()
      table.string('provider_kind', 64).notNullable()
      table.string('provider_model', 200).notNullable()
      table.decimal('cap_usd', 12, 6).nullable()
      table.bigInteger('cap_tokens').nullable()
      table.decimal('spent_usd', 12, 6).notNullable().defaultTo(0)
      table.bigInteger('input_tokens').notNullable().defaultTo(0)
      table.bigInteger('cached_input_tokens').notNullable().defaultTo(0)
      table.bigInteger('cache_write_tokens').notNullable().defaultTo(0)
      table.bigInteger('output_tokens').notNullable().defaultTo(0)
      table.integer('calls').notNullable().defaultTo(0)
      table.string('sandbox_id', 100).nullable()
      table.timestamp('sandbox_used_at').nullable()
      table.timestamp('ended_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.index(['project_id'])
      table.index(['sandbox_id'])
    })

    this.schema.createTable('requirement_verdicts', (table) => {
      table.increments('id')
      table
        .integer('project_id')
        .notNullable()
        .references('id')
        .inTable('projects')
        .onDelete('CASCADE')
      table.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table
        .integer('requirement_id')
        .notNullable()
        .unique()
        .references('id')
        .inTable('requirements')
        .onDelete('CASCADE')
      table
        .integer('review_id')
        .nullable()
        .references('id')
        .inTable('requirement_reviews')
        .onDelete('SET NULL')
      table
        .integer('code_map_id')
        .nullable()
        .references('id')
        .inTable('code_maps')
        .onDelete('SET NULL')
      table.string('repository_url', CODE_MAP_LIMITS.repositoryUrl).notNullable()
      table.string('commit', 64).notNullable()
      table.string('verdict', 16).notNullable()
      table.text('comment').notNullable()
      table.jsonb('missing').notNullable()
      table.jsonb('evidence').notNullable()
      table.jsonb('read_nodes').notNullable()
      table.string('provider_kind', 64).notNullable()
      table.string('provider_model', 200).notNullable()
      table.string('resolution', 16).notNullable()
      table.timestamp('stale_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.index(['project_id'])
    })
  }

  async down() {
    this.schema.dropTable('requirement_verdicts')
    this.schema.dropTable('requirement_reviews')
  }
}
