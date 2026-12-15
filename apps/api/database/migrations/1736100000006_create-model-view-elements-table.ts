import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Which views of a project draw which elements of its architecture model: one row per linked view
 * and element it links (`linkedKeys` of `packages/uml`). Derived from the views, never written by
 * other code than `app/model/services/view-index.ts` (every content write of a linked view, in its
 * transaction) and `node ace model:reindex`; both ends cascade.
 */
export default class extends BaseSchema {
  protected tableName = 'model_view_elements'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table
        .integer('diagram_id')
        .notNullable()
        .references('id')
        .inTable('diagrams')
        .onDelete('CASCADE')
      table
        .integer('element_id')
        .notNullable()
        .references('id')
        .inTable('model_elements')
        .onDelete('CASCADE')
      table.primary(['diagram_id', 'element_id'])
      table.index('element_id')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
