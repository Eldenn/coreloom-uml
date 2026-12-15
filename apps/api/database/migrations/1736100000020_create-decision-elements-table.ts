import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The elements of its project's architecture model a decision names. Unlike a part of a view
 * (`decision_parts`, a line), the link survives a rename of the element and goes with it. Written
 * only by `app/decisions/services/decision-writes.ts`; at most `DECISION_LIMITS.elements` per
 * decision, checked there.
 */
export default class extends BaseSchema {
  protected tableName = 'decision_elements'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table
        .integer('decision_id')
        .notNullable()
        .references('id')
        .inTable('decisions')
        .onDelete('CASCADE')
      table
        .integer('element_id')
        .notNullable()
        .references('id')
        .inTable('model_elements')
        .onDelete('CASCADE')
      table.primary(['decision_id', 'element_id'])
      table.index('element_id')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
