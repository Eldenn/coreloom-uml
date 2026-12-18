import { BaseSchema } from '@adonisjs/lucid/schema'
import { CODE_TEXT_KINDS, CODE_TEXT_ORIGINS } from '#app/code-graphs/constants/code-graph-texts'
import { CODE_MAP_LIMITS } from '#app/code-maps/constants/code-map'

/**
 * The texts of a project's code graph: a name and a sentence per business module and per process,
 * written by the owner's model from the graph's structure (`origin = model`) or by the owner
 * (`origin = owner`, never overwritten by the model). Keyed by the map's code key, never by a map,
 * so they outlive every map; `fingerprint` is the structure they were written from
 * (`structureFingerprint`). The provider kind and model that wrote one are kept, never a
 * credential. One text per project, kind and key: the key may be long, so the unique index is on
 * its md5.
 */
export default class extends BaseSchema {
  protected tableName = 'code_graph_texts'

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
      table.string('code_key', CODE_MAP_LIMITS.codeKey).notNullable()
      table.enum('kind', CODE_TEXT_KINDS).notNullable()
      table.string('name', 200).notNullable()
      table.string('sentence', 600).notNullable()
      table.enum('origin', CODE_TEXT_ORIGINS).notNullable()
      table.string('fingerprint', 64).notNullable()
      table.string('provider_kind', 64).nullable()
      table.string('provider_model', 200).nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.index(['project_id', 'kind'])
    })
    this.schema.raw(
      'CREATE UNIQUE INDEX code_graph_texts_project_kind_key_unique ON code_graph_texts (project_id, kind, md5(code_key))',
    )
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
