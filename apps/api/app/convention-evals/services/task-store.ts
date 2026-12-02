import { createHash } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  GENERATED_TASK_LIMITS,
  type GeneratedTask,
  generatedTaskSchema,
} from '@coreloom-uml/catalog/evals'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigReadyRule from '#app/agent-configs/models/agent-config-ready-rule'
import AgentConfigRule from '#app/agent-configs/models/agent-config-rule'
import { heldReadyRules } from '#app/agent-configs/serializers/agent-config-serializer'
import { type TaskProof, taskProofSchema } from '#app/convention-evals/constants/task-proof'
import ConventionEvalTask from '#app/convention-evals/models/convention-eval-task'

/**
 * Where a kept task stands: `active` runs again; `to_review` waits for a new proof (its own rule's
 * text changed, or the stored task or proof no longer reads); `rule_gone` is skipped, its rule no longer
 * held; `retired` was replaced, retired on request or lost its own rule.
 */
export type TaskState = 'active' | 'to_review' | 'rule_gone' | 'retired'

export const TaskStoreRefusal = {
  /** The task grades a rule the configuration does not hold. */
  RuleNotHeld: 'rule_not_held',
  /** The configuration would hold more than `GENERATED_TASK_LIMITS.perConfig` active tasks. */
  TooMany: 'too_many',
  /** Two tasks of one batch share a slug: which one to keep is not ours to guess. */
  DuplicateSlug: 'duplicate_slug',
} as const
export type TaskStoreRefusal = (typeof TaskStoreRefusal)[keyof typeof TaskStoreRefusal]

export class TaskStoreError extends Error {
  constructor(readonly reason: TaskStoreRefusal) {
    super(`convention tasks not stored: ${reason}`)
  }
}

/** The columns that retire a row, now. */
const retireNow = () => {
  const now = new Date()
  return { retired_at: now, updated_at: now }
}

/** sha256 hex of an own rule's text, to tell later whether it changed since its task was proven. */
export const ruleTextHash = (text: string) => createHash('sha256').update(text).digest('hex')

/** The ready-made rules the configuration holds that the catalog still knows, as `slot rule`. */
async function heldReady(configId: number, client?: TransactionClientContract) {
  const rows = await AgentConfigReadyRule.query({ client }).where('agentConfigId', configId)
  return new Set(heldReadyRules(rows).map(({ slot, rule }) => `${slot} ${rule}`))
}

/** The configuration's own rules, by id. */
async function ownRules(configId: number, client?: TransactionClientContract) {
  const rows = await AgentConfigRule.query({ client }).where('agentConfigId', configId)
  return new Map(rows.map((row) => [row.id, row]))
}

/**
 * Keeps `tasks` for `config` in `trx`, each with its proof: a task with the slug of an active one
 * retires it. Refuses (`TaskStoreError`, the caller's transaction then rolls back) a task whose
 * rule the configuration does not hold and more than `GENERATED_TASK_LIMITS.perConfig` active
 * tasks once stored. An own rule's text is hashed as it reads in this transaction.
 */
export async function storeTasks(
  config: AgentConfig,
  tasks: { task: GeneratedTask; proof: TaskProof }[],
  trx: TransactionClientContract,
): Promise<ConventionEvalTask[]> {
  // One store per configuration at a time, so two cannot pass the limit together.
  await AgentConfig.query({ client: trx }).where('id', config.id).forUpdate().firstOrFail()
  const ready = await heldReady(config.id, trx)
  const own = await ownRules(config.id, trx)
  const stored: ConventionEvalTask[] = []
  if (new Set(tasks.map(({ task }) => task.id)).size !== tasks.length) {
    throw new TaskStoreError(TaskStoreRefusal.DuplicateSlug)
  }
  for (const item of tasks) {
    const task = generatedTaskSchema.parse(item.task)
    const proof = taskProofSchema.parse(item.proof)
    const { rule } = task
    const ownRule = rule.kind === 'own' ? own.get(rule.ruleId) : undefined
    const held = rule.kind === 'ready' ? ready.has(`${rule.slot} ${rule.rule}`) : ownRule
    if (!held) throw new TaskStoreError(TaskStoreRefusal.RuleNotHeld)

    await ConventionEvalTask.query({ client: trx })
      .where('agentConfigId', config.id)
      .where('slug', task.id)
      .whereNull('retiredAt')
      .update(retireNow())
    stored.push(
      await ConventionEvalTask.create(
        {
          userId: config.userId,
          agentConfigId: config.id,
          slug: task.id,
          ruleSlot: rule.kind === 'ready' ? rule.slot : null,
          ruleId: rule.kind === 'ready' ? rule.rule : null,
          agentConfigRuleId: ownRule?.id ?? null,
          ruleTextHash: ownRule ? ruleTextHash(ownRule.text) : null,
          task,
          proof,
          retiredAt: null,
        },
        { client: trx },
      ),
    )
  }
  const active = await ConventionEvalTask.query({ client: trx })
    .where('agentConfigId', config.id)
    .whereNull('retiredAt')
    .count('* as total')
  if (Number(active[0]?.$extras.total) > GENERATED_TASK_LIMITS.perConfig) {
    throw new TaskStoreError(TaskStoreRefusal.TooMany)
  }
  return stored
}

/** Whether the stored task and its proof still read: either one lost waits for a new proof. */
const readable = (row: ConventionEvalTask) => row.task !== null && row.proof !== null

/**
 * Every kept task of `config`, oldest first, with its state. A task whose own rule was deleted
 * reads `rule_gone` and is retired here, its only write (in `client` when one is given).
 */
export async function taskStates(
  config: AgentConfig,
  client?: TransactionClientContract,
): Promise<{ row: ConventionEvalTask; state: TaskState }[]> {
  const rows = await ConventionEvalTask.query({ client })
    .where('agentConfigId', config.id)
    .orderBy('id')
  const ready = await heldReady(config.id, client)
  const own = await ownRules(config.id, client)
  const lost: number[] = []
  const states = rows.map((row): { row: ConventionEvalTask; state: TaskState } => {
    if (row.retiredAt) return { row, state: 'retired' }
    if (row.ruleTextHash !== null) {
      const rule = row.agentConfigRuleId === null ? undefined : own.get(row.agentConfigRuleId)
      if (row.agentConfigRuleId === null) lost.push(row.id)
      if (!rule) return { row, state: 'rule_gone' }
      if (!readable(row) || ruleTextHash(rule.text) !== row.ruleTextHash) {
        return { row, state: 'to_review' }
      }
      return { row, state: 'active' }
    }
    if (!ready.has(`${row.ruleSlot} ${row.ruleId}`)) return { row, state: 'rule_gone' }
    return { row, state: readable(row) ? 'active' : 'to_review' }
  })
  if (lost.length > 0) {
    await ConventionEvalTask.query({ client })
      .whereIn('id', lost)
      .whereNull('retiredAt')
      .update(retireNow())
  }
  return states
}
