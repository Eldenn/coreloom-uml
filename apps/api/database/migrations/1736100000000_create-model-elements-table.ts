import { BaseSchema } from '@adonisjs/lucid/schema'
import { MODEL_LIMITS } from '@coreloom-uml/uml'
import { DEFAULT_MODEL_ELEMENT_STATUS, MODEL_COLUMN_LENGTHS } from '#app/model/constants/model'

/**
 * The elements of a project's architecture model: its people, systems, containers and components,
 * each under a key unique in the project (case-sensitive, like a Mermaid id). `kind` is a plain
 * string, not a database enum: the kinds live in the registry of `packages/uml`, so a new kind
 * needs no migration. Deleting a parent leaves its children without one (`SET NULL`): the write
 * service checks the model that results before it deletes.
 */
export default class extends BaseSchema {
  protected tableName = 'model_elements'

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
      table.string('key', MODEL_LIMITS.keyLength).notNullable()
      table.string('kind', MODEL_COLUMN_LENGTHS.kind).notNullable()
      table
        .integer('parent_id')
        .nullable()
        .references('id')
        .inTable(this.tableName)
        .onDelete('SET NULL')
      table.string('label', MODEL_LIMITS.labelLength).notNullable()
      table.string('description', MODEL_LIMITS.descriptionLength).nullable()
      table.string('technology', MODEL_LIMITS.technologyLength).nullable()
      table.boolean('external').notNullable().defaultTo(false)
      table.string('shape', MODEL_COLUMN_LENGTHS.shape).nullable()
      table
        .string('status', MODEL_COLUMN_LENGTHS.status)
        .notNullable()
        .defaultTo(DEFAULT_MODEL_ELEMENT_STATUS)
      table.string('owner', MODEL_LIMITS.ownerLength).nullable()
      table.jsonb('tags').notNullable().defaultTo('[]')
      table.jsonb('links').notNullable().defaultTo('[]')
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.timestamp('updated_at', { useTz: true }).notNullable()
      table.unique(['project_id', 'key'])
      table.index('user_id')
      table.index('parent_id')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
