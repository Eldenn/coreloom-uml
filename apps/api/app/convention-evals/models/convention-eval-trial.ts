import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { TrialOpinion } from '@coreloom-uml/llm'
import type { DateTime } from 'luxon'
import { usdColumn as usd } from '#app/convention-evals/models/usd-column'
import type { OwnerVerdict } from '#app/convention-evals/services/trial-verdict'

const asJson = { prepare: (value: unknown) => (value === null ? null : JSON.stringify(value)) }

/**
 * One trial of a convention test. `output`, `work`, the opinion and the reasons were filtered for
 * secrets before they were stored; a trial that leaked keeps none of them (`errorReason` =
 * `leaked`).
 */
export default class ConventionEvalTrial extends BaseModel {
  static table = 'convention_eval_trials'

  @column({ isPrimary: true })
  declare id: number

  @column()
  declare runId: number

  @column()
  declare taskId: string

  /** The assistant's task this trial graded, null for a hand-written task (or once it is deleted). */
  @column()
  declare generatedTaskId: number | null

  @column()
  declare ruleSlot: string

  @column()
  declare ruleId: string

  @column()
  declare condition: string

  @column()
  declare attempt: number

  @column()
  declare successVerdict: string | null

  @column()
  declare successReason: string | null

  @column()
  declare complianceVerdict: string | null

  @column()
  declare complianceReason: string | null

  @column()
  declare errorReason: string | null

  @column()
  declare inputTokens: number

  @column()
  declare cachedInputTokens: number

  @column()
  declare cacheWriteTokens: number

  @column()
  declare outputTokens: number

  @column(usd)
  declare costUsd: number | null

  @column()
  declare durationMs: number

  @column()
  declare output: string | null

  /** What the agent left in its repository, captured in its sandbox; null when not captured. */
  @column()
  declare work: string | null

  /** The model's opinion of the trial: an aid to the owner, never a verdict. */
  @column(asJson)
  declare opinion: TrialOpinion | null

  /** Why there is no opinion: the provider's failure, `cap_reached`, `aborted`. */
  @column()
  declare opinionFailure: string | null

  /** The owner's verdict: the result of the trial. */
  @column(asJson)
  declare ownerVerdict: OwnerVerdict | null

  @column.dateTime()
  declare ownerVerdictAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime
}
