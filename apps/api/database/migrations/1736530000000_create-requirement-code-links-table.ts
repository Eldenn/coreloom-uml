import { BaseSchema } from '@adonisjs/lucid/schema'
import { CODE_MAP_LIMITS } from '#app/code-maps/constants/code-map'

/**
 * Where a project's requirements live in its code: one row per requirement and node of the code
 * graph, by code key (never a line, never a map), so that a link outlives every map. `state` is
 * where the owner stands (`proposed` by the owner's model, `confirmed` or `dismissed` by the
 * owner), `orphaned_at` says the node is in no newer map (the state stays: a node that comes back
 * clears it). The commit a proposal was made at and the provider kind and model that made it are
 * kept, never a credential; no source code is ever stored here. `state` and `origin` are plain
 * strings (`RequirementLinkState`, `RequirementLinkOrigin`), checked by the code. The key may be
 * long, so the unique index is on its md5.
 */
export default class extends BaseSchema {
  protected tableName = 'requirement_code_links'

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
      table
        .integer('requirement_id')
        .notNullable()
        .references('id')
        .inTable('requirements')
        .onDelete('CASCADE')
      table.string('code_key', CODE_MAP_LIMITS.codeKey).notNullable()
      table.string('state', 16).notNullable()
      table.timestamp('orphaned_at').nullable()
      table.string('proposed_commit', 64).nullable()
      table.string('origin', 16).notNullable()
      table.string('provider_kind', 64).nullable()
      table.string('provider_model', 200).nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.index(['project_id'])
    })
    this.schema.raw(
      'CREATE UNIQUE INDEX requirement_code_links_requirement_key_unique ON requirement_code_links (requirement_id, md5(code_key))',
    )
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
