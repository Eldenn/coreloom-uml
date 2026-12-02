import { BaseModel, column } from '@adonisjs/lucid/orm'
import { type GeneratedTask, generatedTaskSchema } from '@coreloom-uml/catalog/evals'
import type { DateTime } from 'luxon'
import { taskProofSchema } from '#app/convention-evals/services/proof-store'
import type { TaskProof } from '#app/convention-evals/services/task-proof'

/** Stored as JSON, read back through `schema`: null when the stored value no longer parses. */
const checked = <T>(schema: { safeParse: (value: unknown) => { data?: T } }) => ({
  prepare: (value: T) => JSON.stringify(value),
  consume: (value: unknown): T | null => schema.safeParse(value).data ?? null,
})

/**
 * A convention task the assistant designed and the owner kept, for one agent configuration. It
 * grades a ready-made rule (`ruleSlot`, `ruleId`) or one of the owner's rules
 * (`agentConfigRuleId`, null once that rule is deleted, and `ruleTextHash`, its text when proven).
 * Retired rather than deleted, so the runs that used it still name it.
 */
export default class ConventionEvalTask extends BaseModel {
  static table = 'convention_eval_tasks'

  @column({ isPrimary: true })
  declare id: number

  @column()
  declare userId: number

  @column()
  declare agentConfigId: number

  /** The task's id: one active task per slug and configuration. */
  @column()
  declare slug: string

  @column()
  declare ruleSlot: string | null

  @column()
  declare ruleId: string | null

  @column()
  declare agentConfigRuleId: number | null

  @column()
  declare ruleTextHash: string | null

  /** Null when the stored task no longer reads as a `GeneratedTask`. */
  @column(checked<GeneratedTask>(generatedTaskSchema))
  declare task: GeneratedTask | null

  /** The proof when it was kept; null when it no longer reads. */
  @column(checked<TaskProof>(taskProofSchema))
  declare proof: TaskProof | null

  @column.dateTime()
  declare retiredAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
