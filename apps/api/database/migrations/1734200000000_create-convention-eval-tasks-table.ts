import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The convention tasks the assistant designed for an agent configuration and the owner kept: the
 * task (checked by `generatedTaskSchema` on every read), its proof, and the rule it grades: a
 * ready-made rule by its slot and id, or one of the owner's rules by its row (emptied when the rule
 * is deleted) and the hash of its text when proven. A row is never deleted while its configuration
 * stands, only retired, so the runs that used it still name it. `convention_eval_run_tasks` says
 * which of them a run used, `convention_eval_trials.generated_task_id` which one a trial graded.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('convention_eval_tasks', (table) => {
      table.increments('id').notNullable()
      table.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table
        .integer('agent_config_id')
        .notNullable()
        .references('id')
        .inTable('agent_configs')
        .onDelete('CASCADE')
      table.string('slug', 60).notNullable()
      table.string('rule_slot', 100).nullable()
      table.string('rule_id', 100).nullable()
      table
        .integer('agent_config_rule_id')
        .nullable()
        .references('id')
        .inTable('agent_config_rules')
        .onDelete('SET NULL')
      table.string('rule_text_hash', 64).nullable()
      table.jsonb('task').notNullable()
      table.jsonb('proof').notNullable()
      table.timestamp('retired_at', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.timestamp('updated_at', { useTz: true }).notNullable()
      table.index('agent_config_rule_id')
    })
    // A ready-made rule (slot and id), or an own rule (its text's hash; the link may be emptied).
    this.schema.raw(
      `ALTER TABLE convention_eval_tasks ADD CONSTRAINT convention_eval_tasks_rule CHECK (
        (rule_slot IS NOT NULL AND rule_id IS NOT NULL
          AND agent_config_rule_id IS NULL AND rule_text_hash IS NULL)
        OR (rule_slot IS NULL AND rule_id IS NULL AND rule_text_hash IS NOT NULL)
      )`,
    )
    this.schema.raw(
      `CREATE UNIQUE INDEX convention_eval_tasks_active_slug
        ON convention_eval_tasks (agent_config_id, slug) WHERE retired_at IS NULL`,
    )
    this.schema.createTable('convention_eval_run_tasks', (table) => {
      table
        .integer('run_id')
        .notNullable()
        .references('id')
        .inTable('convention_eval_runs')
        .onDelete('CASCADE')
      table
        .integer('task_id')
        .notNullable()
        .references('id')
        .inTable('convention_eval_tasks')
        .onDelete('CASCADE')
      table.primary(['run_id', 'task_id'])
      table.index('task_id')
    })
    this.schema.alterTable('convention_eval_trials', (table) => {
      table
        .integer('generated_task_id')
        .nullable()
        .references('id')
        .inTable('convention_eval_tasks')
        .onDelete('SET NULL')
    })
  }

  async down() {
    this.schema.alterTable('convention_eval_trials', (table) => {
      table.dropColumn('generated_task_id')
    })
    this.schema.dropTable('convention_eval_run_tasks')
    this.schema.dropTable('convention_eval_tasks')
  }
}
