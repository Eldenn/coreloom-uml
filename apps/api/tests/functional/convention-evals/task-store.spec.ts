/**
 * The assistant's convention tasks as they are kept: a new task retires the active one of the same
 * slug, and each task reads as whether its rule still holds as it was proven.
 */
import db from '@adonisjs/lucid/services/db'
import {
  GENERATED_TASK_LIMITS,
  type GeneratedRule,
  type GeneratedTask,
  Polarity,
  Verdict,
} from '@coreloom-uml/catalog/evals'
import { test } from '@japa/runner'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigReadyRule from '#app/agent-configs/models/agent-config-ready-rule'
import AgentConfigRule from '#app/agent-configs/models/agent-config-rule'
import type { TaskProof } from '#app/convention-evals/constants/task-proof'
import ConventionEvalTask from '#app/convention-evals/models/convention-eval-task'
import {
  ruleTextHash,
  storeTasks,
  TaskStoreError,
  TaskStoreRefusal,
  taskStates,
} from '#app/convention-evals/services/task-store'
import { makeUser } from '#tests/helpers/convention-evals'

const PASS = { verdict: Verdict.Pass, reason: 'ok' }
const PROOF: TaskProof = {
  holds: true,
  untouched: Verdict.Fail,
  reference: { success: PASS, compliance: PASS },
  violation: { success: PASS, compliance: { verdict: Verdict.Fail, reason: 'broke it' } },
  problem: null,
}

const READY = {
  kind: 'ready',
  slot: 'git.commit-messages',
  rule: 'conventional',
} as const satisfies GeneratedRule

function task(id: string, rule: GeneratedRule, instruction = 'Fix the sum.'): GeneratedTask {
  return {
    id,
    rule,
    polarity: Polarity.Applies,
    instruction,
    files: { 'src/sum.js': 'export const sum = (a, b) => a - b\n' },
    success: 'exit 0',
    compliance: 'exit 0',
    reference: 'true',
    violation: 'true',
  }
}

async function makeConfig() {
  const user = await makeUser()
  const config = await AgentConfig.create({
    userId: user.id,
    projectId: null,
    name: 'Storefront',
    targets: ['generic'],
    revision: 1,
  })
  await AgentConfigReadyRule.create({
    agentConfigId: config.id,
    slot: READY.slot,
    rule: READY.rule,
    value: null,
  })
  const own = await AgentConfigRule.create({
    agentConfigId: config.id,
    section: 'Code style',
    text: 'Name every exported function with a verb.',
    source: 'manual',
    position: 0,
  })
  return { config, own }
}

const store = (config: AgentConfig, tasks: GeneratedTask[]) =>
  db.transaction((trx) =>
    storeTasks(
      config,
      tasks.map((item) => ({ task: item, proof: PROOF })),
      trx,
    ),
  )

/** Stores one task and answers its row. */
async function storeOne(config: AgentConfig, item: GeneratedTask) {
  const [row] = await store(config, [item])
  if (!row) throw new Error('nothing stored')
  return row
}

const stateOf = async (config: AgentConfig, id: number) =>
  (await taskStates(config)).find(({ row }) => row.id === id)?.state

test.group('Convention tests - storing the assistant tasks', () => {
  test('a new slug replaces the active one', async ({ assert }) => {
    const { config } = await makeConfig()
    const first = await storeOne(config, task('fix-sum', READY))
    const second = await storeOne(config, task('fix-sum', READY, 'Fix the sum again.'))

    await first.refresh()
    assert.isNotNull(first.retiredAt)
    assert.isNull(second.retiredAt)
    assert.equal(await stateOf(config, first.id), 'retired')
    assert.equal(await stateOf(config, second.id), 'active')
    assert.equal(second.task?.instruction, 'Fix the sum again.')
    assert.deepEqual(second.proof, PROOF)
    assert.equal(second.ruleSlot, READY.slot)
    assert.equal(second.ruleId, READY.rule)
  })

  test('an edited own rule makes its task to_review', async ({ assert }) => {
    const { config, own } = await makeConfig()
    const row = await storeOne(config, task('verb-names', { kind: 'own', ruleId: own.id }))
    assert.equal(row.agentConfigRuleId, own.id)
    assert.equal(row.ruleTextHash, ruleTextHash(own.text))
    assert.equal(await stateOf(config, row.id), 'active')

    own.text = 'Name every exported function with a noun.'
    await own.save()
    assert.equal(await stateOf(config, row.id), 'to_review')
  })

  test('a deleted own rule retires its task', async ({ assert }) => {
    const { config, own } = await makeConfig()
    const row = await storeOne(config, task('verb-names', { kind: 'own', ruleId: own.id }))
    await own.delete()

    assert.equal(await stateOf(config, row.id), 'rule_gone')
    await row.refresh()
    assert.isNull(row.agentConfigRuleId)
    assert.isNotNull(row.retiredAt)
    assert.equal(await stateOf(config, row.id), 'retired')
  })

  test('a ready rule no longer held reads rule_gone', async ({ assert }) => {
    const { config } = await makeConfig()
    const row = await storeOne(config, task('fix-sum', READY))
    await AgentConfigReadyRule.query().where('agentConfigId', config.id).delete()

    assert.equal(await stateOf(config, row.id), 'rule_gone')
    await row.refresh()
    assert.isNull(row.retiredAt)
  })

  test('a task that no longer parses reads to_review', async ({ assert }) => {
    const { config } = await makeConfig()
    const row = await storeOne(config, task('fix-sum', READY))
    await db
      .from('convention_eval_tasks')
      .where('id', row.id)
      .update({ task: JSON.stringify({ id: 'fix-sum' }) })

    assert.equal(await stateOf(config, row.id), 'to_review')
  })

  test('a proof that no longer parses reads to_review', async ({ assert }) => {
    const { config } = await makeConfig()
    const row = await storeOne(config, task('fix-sum', READY))
    await db
      .from('convention_eval_tasks')
      .where('id', row.id)
      .update({ proof: JSON.stringify({ holds: 'yes' }) })

    assert.equal(await stateOf(config, row.id), 'to_review')
  })

  test('refuses an unheld rule, a slug twice in one batch and storing past the limit', async ({
    assert,
  }) => {
    const { config } = await makeConfig()
    const refusal = async (tasks: GeneratedTask[]) => {
      try {
        await store(config, tasks)
      } catch (error) {
        if (error instanceof TaskStoreError) return error.reason
        throw error
      }
      return null
    }
    assert.equal(
      await refusal([task('fix-sum', { kind: 'ready', slot: READY.slot, rule: 'free' })]),
      TaskStoreRefusal.RuleNotHeld,
    )
    assert.equal(
      await refusal([task('verb-names', { kind: 'own', ruleId: 999_999 })]),
      TaskStoreRefusal.RuleNotHeld,
    )
    assert.equal(
      await refusal([task('fix-sum', READY), task('fix-sum', READY, 'Again.')]),
      TaskStoreRefusal.DuplicateSlug,
    )
    const many = Array.from({ length: GENERATED_TASK_LIMITS.perConfig + 1 }, (_, index) =>
      task(`task-${String(index)}`, READY),
    )
    assert.equal(await refusal(many), TaskStoreRefusal.TooMany)
    assert.lengthOf(await ConventionEvalTask.query().where('agentConfigId', config.id), 0)
  })
})
