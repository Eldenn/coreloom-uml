import { BaseSchema } from '@adonisjs/lucid/schema'
import { MODEL_LIMITS } from '@coreloom-uml/uml'
import { MODEL_COLUMN_LENGTHS } from '#app/model/constants/model'

/**
 * The relations of a project's architecture model. A relation is identified by its ends and its
 * label (`''` when it has none), and goes with either end.
 */
export default class extends BaseSchema {
  protected tableName = 'model_relations'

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
        .integer('from_id')
        .notNullable()
        .references('id')
        .inTable('model_elements')
        .onDelete('CASCADE')
      table
        .integer('to_id')
        .notNullable()
        .references('id')
        .inTable('model_elements')
        .onDelete('CASCADE')
      table.string('label', MODEL_LIMITS.relationLabelLength).notNullable().defaultTo('')
      table.string('technology', MODEL_LIMITS.technologyLength).nullable()
      table.string('interaction', MODEL_COLUMN_LENGTHS.interaction).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.timestamp('updated_at', { useTz: true }).notNullable()
      table.unique(['from_id', 'to_id', 'label'])
      table.index('to_id')
      table.index('project_id')
      table.index('user_id')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
