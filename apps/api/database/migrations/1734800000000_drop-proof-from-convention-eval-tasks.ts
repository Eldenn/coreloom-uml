import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * A kept convention task no longer carries a proof: the owner judges each trial instead of the
 * task's own graders. Rolled back, the column comes back empty.
 */
export default class extends BaseSchema {
  protected tableName = 'convention_eval_tasks'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('proof')
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.jsonb('proof').nullable()
    })
  }
}
