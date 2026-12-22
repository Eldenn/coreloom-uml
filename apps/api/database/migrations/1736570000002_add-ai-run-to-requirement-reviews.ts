import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The run a review session belongs to (`ai_runs`), null for a session the browser opened: a run's
 * session lives as long as a run may, not the hour of a browser's.
 */
export default class extends BaseSchema {
  protected tableName = 'requirement_reviews'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.integer('ai_run_id').nullable().references('id').inTable('ai_runs').onDelete('SET NULL')
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('ai_run_id')
    })
  }
}
