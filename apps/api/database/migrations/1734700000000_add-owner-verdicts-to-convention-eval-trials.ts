import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * What the owner judges a trial on: the work the agent left in its repository (captured in its
 * sandbox, filtered for secrets), the model's opinion of it (or why there is none), and the
 * owner's own verdict with when it was given.
 */
export default class extends BaseSchema {
  protected tableName = 'convention_eval_trials'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.text('work').nullable()
      table.jsonb('opinion').nullable()
      table.string('opinion_failure', 64).nullable()
      table.jsonb('owner_verdict').nullable()
      table.timestamp('owner_verdict_at', { useTz: true }).nullable()
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('work')
      table.dropColumn('opinion')
      table.dropColumn('opinion_failure')
      table.dropColumn('owner_verdict')
      table.dropColumn('owner_verdict_at')
    })
  }
}
