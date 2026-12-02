import { BaseModel, column, hasMany, manyToMany } from '@adonisjs/lucid/orm'
import type { HasMany, ManyToMany } from '@adonisjs/lucid/types/relations'
import type { DateTime } from 'luxon'
import type {
  EvalAgent,
  EvalFailureReason,
  EvalPath,
  EvalRunStatus,
  SkippedTask,
} from '#app/convention-evals/constants/convention-evals'
import ConventionEvalTask from '#app/convention-evals/models/convention-eval-task'
import ConventionEvalTrial from '#app/convention-evals/models/convention-eval-trial'
import { usdColumn as usd } from '#app/convention-evals/models/usd-column'
import type { ProviderKind } from '#app/llm-connections/constants/llm-connections'

/**
 * A convention test of an agent configuration: who ran it (`userId`, the configuration's owner),
 * how and with what, and how it ended. Its trials hold the verdicts. No credential, ever.
 */
export default class ConventionEvalRun extends BaseModel {
  static table = 'convention_eval_runs'

  @column({ isPrimary: true })
  declare id: number

  @column()
  declare userId: number

  @column()
  declare agentConfigId: number

  @column()
  declare path: EvalPath

  @column()
  declare agent: EvalAgent

  @column()
  declare providerKind: ProviderKind

  @column()
  declare model: string

  @column()
  declare status: EvalRunStatus

  @column()
  declare failureReason: EvalFailureReason | string | null

  @column(usd)
  declare capUsd: number

  @column(usd)
  declare estimateLowUsd: number | null

  @column(usd)
  declare estimateHighUsd: number | null

  @column()
  declare pricesCheckedOn: string

  @column(usd)
  declare costUsd: number | null

  @column()
  declare inputTokens: number

  @column()
  declare cachedInputTokens: number

  @column()
  declare cacheWriteTokens: number

  @column()
  declare outputTokens: number

  @column()
  declare trialCount: number

  @column()
  declare configRevision: number

  @column()
  declare catalogVersion: string

  /** The assistant's tasks the run was started with but left out, and why; null when none. */
  @column({
    prepare: (value: SkippedTask[] | null) => (value === null ? null : JSON.stringify(value)),
  })
  declare skippedTasks: SkippedTask[] | null

  @column.dateTime()
  declare startedAt: DateTime | null

  @column.dateTime()
  declare endedAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @hasMany(() => ConventionEvalTrial, { foreignKey: 'runId' })
  declare trials: HasMany<typeof ConventionEvalTrial>

  /** The assistant's tasks this run used; none for a run of the hand-written tasks alone. */
  @manyToMany(() => ConventionEvalTask, {
    pivotTable: 'convention_eval_run_tasks',
    pivotForeignKey: 'run_id',
    pivotRelatedForeignKey: 'task_id',
  })
  declare tasks: ManyToMany<typeof ConventionEvalTask>
}
