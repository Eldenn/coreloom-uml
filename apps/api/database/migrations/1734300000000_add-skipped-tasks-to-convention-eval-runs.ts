import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The assistant's tasks a convention test was started with but left out, and why
 * (`[{ taskId, slug, reason }]`, `SkippedTaskReason`): a task whose rule is gone, that waits for a
 * new proof, was retired since, or whose files clash with the rendered conventions. Null when none.
 */
export default class extends BaseSchema {
  protected tableName = 'convention_eval_runs'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.jsonb('skipped_tasks').nullable()
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('skipped_tasks')
    })
  }
}
