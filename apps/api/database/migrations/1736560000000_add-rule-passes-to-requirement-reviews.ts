import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Rule passes a requirement review session made (the rules a business module's code applies,
 * proposed by the owner's model), counted apart from its verdicts (`calls`): each kind is bounded
 * on its own (`requirementsPerReview`, `RULE_PASS_LIMITS.modulesPerReview`), under the session's
 * one cap.
 */
export default class extends BaseSchema {
  protected tableName = 'requirement_reviews'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.integer('rule_passes').notNullable().defaultTo(0)
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('rule_passes')
    })
  }
}
