/**
 * The assistant's convention tests: a task is proven in sandboxes before a plan may carry it, a
 * plan accepted stores its tasks and queues one run, and a run or a task is the caller's only.
 * E2B is swapped for `FakeEvalSandboxes` and the job's dispatch is stubbed.
 */
import db from '@adonisjs/lucid/services/db'
import { type GeneratedTask, Polarity, taskFingerprint, Verdict } from '@coreloom-uml/catalog/evals'
import { test } from '@japa/runner'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigReadyRule from '#app/agent-configs/models/agent-config-ready-rule'
import AgentConfigRule from '#app/agent-configs/models/agent-config-rule'
import { updateRule } from '#app/agent-configs/services/agent-rules'
import { type ActionContext, NOT_FOUND_SENTENCE } from '#app/assistant/actions/action'
import { actionTools } from '#app/assistant/actions/registry'
import { ActionStatus, AssistantRole, type StoredAction } from '#app/assistant/constants/assistant'
import AssistantConversation from '#app/assistant/models/assistant-conversation'
import AssistantMessage from '#app/assistant/models/assistant-message'
import { ActionDecision, answerAction } from '#app/assistant/services/assistant-actions'
import { RepositorySession } from '#app/assistant/services/repository-session'
import type { TaskProof } from '#app/convention-evals/constants/task-proof'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import ConventionEvalTask from '#app/convention-evals/models/convention-eval-task'
import { GRADE_SCRIPTS, SETUP_FILES, SOLVE } from '#app/convention-evals/services/eval-commands'
import { readProof, recordProof } from '#app/convention-evals/services/proof-store'
import { storeTasks } from '#app/convention-evals/services/task-store'
import type User from '#app/users/models/user'
import { freeLock, makeUser, stubDispatch, turnOn } from '#tests/helpers/convention-evals'
import { FakeEvalSandboxes } from '#tests/helpers/fake-eval-sandbox'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

const PROVIDER = { kind: 'mistral', model: 'mistral-small-2603' } as const
const PASS = { verdict: Verdict.Pass, reason: 'ok' }
const PROOF: TaskProof = {
  holds: true,
  untouched: Verdict.Fail,
  reference: { success: PASS, compliance: PASS },
  violation: { success: PASS, compliance: { verdict: Verdict.Fail, reason: 'broke it' } },
  problem: null,
}
const READY = { kind: 'ready', slot: 'git.commit-messages', rule: 'conventional' } as const

function task(id: string, rule: GeneratedTask['rule'] = READY, instruction = 'Fix the sum.') {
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
  } satisfies GeneratedTask
}

let fake: FakeEvalSandboxes

/** An account with the flag on, a configuration holding Conventional Commits and an own rule. */
async function setup() {
  const user = await makeUser()
  await turnOn(user)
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
  const conversation = await AssistantConversation.create({ userId: user.id, title: '' })
  return { user, config, own, conversation }
}

/** Calls one tool as the loop does, in the conversation: its answer and what it proposed. */
async function call(user: User, conversationId: number, name: string, input: unknown) {
  const proposals: StoredAction[] = []
  const context: ActionContext = {
    conversationId,
    read: async () => '',
    repository: new RepositorySession(user, conversationId),
    web: { searches: 0 },
    provider: PROVIDER,
  }
  const tool = (await actionTools(user, proposals, context)).find((item) => item.name === name)
  if (!tool) throw new Error(`${name} is not offered`)
  return { answer: await tool.run(input), proposals }
}

/** Stores the proposals as an assistant message and accepts the first, the job stubbed. */
async function accept(user: User, conversationId: number, proposals: StoredAction[]) {
  const message = await AssistantMessage.create({
    conversationId,
    role: AssistantRole.Assistant,
    content: 'Proposed.',
    actions: proposals,
  })
  const stub = stubDispatch()
  try {
    const outcome = await answerAction(
      ActionDecision.Accept,
      { conversationId, messageId: message.id, index: 0 },
      user,
    )
    return { outcome, sent: stub.sent }
  } finally {
    stub.restore()
  }
}

const keep = (config: AgentConfig, tasks: GeneratedTask[]) =>
  db.transaction((trx) =>
    storeTasks(
      config,
      tasks.map((item) => ({ task: item, proof: PROOF })),
      trx,
    ),
  )

test.group('Assistant actions - convention tests', (group) => {
  group.each.setup(async () => {
    fake = new FakeEvalSandboxes().install()
    const rollback = await withDefaultFlags()
    return async () => {
      fake.restore()
      await rollback()
    }
  })

  test('proving a task records its proof in the conversation', async ({ assert }) => {
    const { user, config, conversation } = await setup()
    const item = { ...task('fix-sum'), violation: 'echo broken' }
    // Three sandboxes at once: each grades what its own solution left.
    const solutions = new Map<string, string>()
    fake.restore()
    fake = new FakeEvalSandboxes({
      answer: (command, envs, sandboxId) => {
        if (command === SETUP_FILES) return { exitCode: 0, output: `${'a'.repeat(40)}\n` }
        if (command === SOLVE) solutions.set(sandboxId, envs.SOLUTION_SCRIPT ?? '')
        if (command !== GRADE_SCRIPTS) return undefined
        const compliance = solutions.get(sandboxId) === item.violation ? 1 : 0
        return {
          exitCode: 0,
          output: JSON.stringify({
            success: { code: 0, output: 'ok' },
            compliance: { code: compliance, output: 'graded' },
          }),
        }
      },
    }).install()

    const { answer } = await call(user, conversation.id, 'prove_convention_task', {
      agentConfigId: config.id,
      task: item,
    })

    assert.propertyVal(answer, 'holds', true)
    const proof = await readProof(conversation.id, taskFingerprint(item))
    assert.deepEqual(proof, answer as TaskProof)
  })

  test('a plan whose task was not proven is refused', async ({ assert }) => {
    const { user, config, conversation } = await setup()

    const { answer, proposals } = await call(user, conversation.id, 'plan_convention_test', {
      agentConfigId: config.id,
      tasks: [task('fix-sum')],
    })

    assert.include(String(answer), 'Prove this task first with prove_convention_task.')
    assert.lengthOf(proposals, 0)
  })

  test('a task changed after its proof is refused', async ({ assert }) => {
    const { user, config, conversation } = await setup()
    await recordProof(conversation.id, taskFingerprint(task('fix-sum')), PROOF)

    const { answer, proposals } = await call(user, conversation.id, 'plan_convention_test', {
      agentConfigId: config.id,
      tasks: [task('fix-sum', READY, 'Fix the sum, quickly.')],
    })

    assert.include(String(answer), 'Prove this task first with prove_convention_task.')
    assert.lengthOf(proposals, 0)
  })

  test('accepting stores the tasks and queues one run with the fixed tasks of held rules', async ({
    assert,
  }) => {
    const { user, config, conversation } = await setup()
    const item = task('fix-sum')
    await recordProof(conversation.id, taskFingerprint(item), PROOF)

    const { answer, proposals } = await call(user, conversation.id, 'plan_convention_test', {
      agentConfigId: config.id,
      tasks: [item],
      // What the model sends of these is never kept.
      provider: { kind: 'anthropic', model: 'claude-sonnet-5-5' },
      proofs: { forged: { ...PROOF } },
    })
    assert.isNull(answer)
    assert.lengthOf(proposals, 1)
    assert.deepEqual(proposals[0]?.input.provider, PROVIDER)
    assert.deepEqual(proposals[0]?.input.proofs, { [taskFingerprint(item)]: PROOF })

    const { outcome, sent } = await accept(user, conversation.id, proposals)
    try {
      assert.properties(outcome, ['action'])
      const action = (outcome as { action: { status: string; result: unknown } }).action
      assert.equal(action.status, ActionStatus.Accepted)
      const stored = await ConventionEvalTask.query().where('agentConfigId', config.id)
      assert.lengthOf(stored, 1)
      assert.deepEqual(stored[0]?.task, item)
      const run = await ConventionEvalRun.query()
        .where('agentConfigId', config.id)
        .preload('tasks')
        .firstOrFail()
      assert.deepEqual(action.result, { kind: 'convention_eval_run', id: run.id })
      assert.deepEqual(
        run.tasks.map((row) => row.id),
        [stored[0]?.id],
      )
      // One hand-written task (Conventional Commits) and the assistant's, each under two
      // conditions, three attempts each.
      assert.equal(run.trialCount, 2 * 2 * 3)
      assert.equal(run.providerKind, PROVIDER.kind)
      assert.deepEqual(sent, [{ runId: run.id, provider: PROVIDER }])
    } finally {
      await freeLock(user.id)
    }
  })

  test('an own rule edited since the card makes it changed', async ({ assert }) => {
    const { user, config, own, conversation } = await setup()
    const item = task('verb-names', { kind: 'own', ruleId: own.id })
    await recordProof(conversation.id, taskFingerprint(item), PROOF)
    const { proposals } = await call(user, conversation.id, 'plan_convention_test', {
      agentConfigId: config.id,
      tasks: [item],
    })
    assert.lengthOf(proposals, 1)

    await updateRule(config.id, own.id, user, { text: 'Name every exported function well.' })
    const { outcome, sent } = await accept(user, conversation.id, proposals)

    assert.properties(outcome, ['conflict'])
    assert.equal((outcome as { conflict: { code: string } }).conflict.code, 'changed')
    assert.lengthOf(sent, 0)
    assert.lengthOf(await ConventionEvalTask.query().where('agentConfigId', config.id), 0)
  })

  test('rerun runs the active tasks only', async ({ assert }) => {
    const { user, config, conversation } = await setup()
    const [first, second] = await keep(config, [task('fix-sum'), task('fix-product')])
    if (!first || !second) throw new Error('nothing stored')
    second.retiredAt = second.createdAt
    await second.save()

    const { answer, proposals } = await call(user, conversation.id, 'rerun_convention_test', {
      agentConfigId: config.id,
    })
    assert.isNull(answer)
    const { outcome, sent } = await accept(user, conversation.id, proposals)
    try {
      assert.properties(outcome, ['action'])
      const run = await ConventionEvalRun.query()
        .where('agentConfigId', config.id)
        .preload('tasks')
        .firstOrFail()
      assert.deepEqual(
        run.tasks.map((row) => row.id),
        [first.id],
      )
      assert.lengthOf(sent, 1)
    } finally {
      await freeLock(user.id)
    }
  })

  test('retire marks the task retired', async ({ assert }) => {
    const { user, config, conversation } = await setup()
    const [row] = await keep(config, [task('fix-sum')])
    if (!row) throw new Error('nothing stored')

    const { proposals } = await call(user, conversation.id, 'retire_convention_task', {
      taskId: row.id,
    })
    assert.lengthOf(proposals, 1)
    assert.isTrue(proposals[0]?.destructive)
    const { outcome } = await accept(user, conversation.id, proposals)

    assert.properties(outcome, ['action'])
    await row.refresh()
    assert.isNotNull(row.retiredAt)
  })

  test("another account's configuration is not found", async ({ assert }) => {
    const { config, own } = await setup()
    const [row] = await keep(config, [task('fix-sum')])
    if (!row) throw new Error('nothing stored')
    const other = await makeUser()
    await turnOn(other)
    const conversation = await AssistantConversation.create({ userId: other.id, title: '' })
    const item = task('fix-sum')
    await recordProof(conversation.id, taskFingerprint(item), PROOF)

    for (const [name, input] of [
      ['prove_convention_task', { agentConfigId: config.id, task: item }],
      ['plan_convention_test', { agentConfigId: config.id, tasks: [item] }],
      ['rerun_convention_test', { agentConfigId: config.id }],
      ['retire_convention_task', { taskId: row.id }],
      [
        'plan_convention_test',
        { agentConfigId: config.id, tasks: [task('x', { kind: 'own', ruleId: own.id })] },
      ],
    ] as const) {
      const { answer, proposals } = await call(other, conversation.id, name, input)
      assert.equal(answer, NOT_FOUND_SENTENCE, name)
      assert.lengthOf(proposals, 0)
    }
    assert.lengthOf(fake.created, 0)
  })
})
