/**
 * The assistant's convention tests: a task is proven in sandboxes before a plan may carry it, a
 * plan accepted stores its tasks and queues one run, and a run or a task is the caller's only.
 * E2B is swapped for `FakeEvalSandboxes` and the job's dispatch is stubbed.
 */
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import redis from '@adonisjs/redis/services/main'
import { type GeneratedTask, Polarity, taskFingerprint, Verdict } from '@coreloom-uml/catalog/evals'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { toolCallingModel } from '@coreloom-uml/llm/testing'
import { test } from '@japa/runner'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigReadyRule from '#app/agent-configs/models/agent-config-ready-rule'
import AgentConfigRule from '#app/agent-configs/models/agent-config-rule'
import { updateRule } from '#app/agent-configs/services/agent-rules'
import Architecture from '#app/architectures/models/architecture'
import { type ActionContext, NOT_FOUND_SENTENCE } from '#app/assistant/actions/action'
import { READ_CONVENTION_TEST_LIMITS } from '#app/assistant/actions/convention-test-actions'
import { actionTools } from '#app/assistant/actions/registry'
import { ActionStatus, AssistantRole, type StoredAction } from '#app/assistant/constants/assistant'
import AssistantConversation from '#app/assistant/models/assistant-conversation'
import AssistantMessage from '#app/assistant/models/assistant-message'
import { ActionDecision, answerAction } from '#app/assistant/services/assistant-actions'
import { RepositorySession } from '#app/assistant/services/repository-session'
import { CONVENTION_EVAL_BUSY } from '#app/convention-evals/constants/convention-evals'
import type { TaskProof } from '#app/convention-evals/constants/task-proof'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import ConventionEvalTask from '#app/convention-evals/models/convention-eval-task'
import ConventionEvalTrial from '#app/convention-evals/models/convention-eval-trial'
import { GRADE_SCRIPTS, SETUP_FILES, SOLVE } from '#app/convention-evals/services/eval-commands'
import { acquireEvalLock } from '#app/convention-evals/services/eval-lock'
import { type EvalPlan, fixedTasksOf, planEval } from '#app/convention-evals/services/eval-plan'
import { evalCapUsd, saveEvalCapUsd } from '#app/convention-evals/services/eval-settings'
import { readProof, recordProof } from '#app/convention-evals/services/proof-store'
import { storeTasks } from '#app/convention-evals/services/task-store'
import LanguageModels from '#app/llm/services/language-models'
import { deleteApiKey } from '#app/llm-connections/services/llm-api-keys'
import Project from '#app/projects/models/project'
import type User from '#app/users/models/user'
import {
  freeLock,
  json,
  lockIsFree,
  makeUser,
  stubDispatch,
  turnOn,
  useModel,
} from '#tests/helpers/convention-evals'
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
async function call(
  user: User,
  conversationId: number,
  name: string,
  input: unknown,
  provider: ActionContext['provider'] = PROVIDER,
  signal?: AbortSignal,
) {
  const proposals: StoredAction[] = []
  const context: ActionContext = {
    conversationId,
    read: async () => '',
    repository: new RepositorySession(user, conversationId),
    web: { searches: 0 },
    provider,
  }
  const tool = (await actionTools(user, proposals, context)).find((item) => item.name === name)
  if (!tool) throw new Error(`${name} is not offered`)
  return { answer: await tool.run(input, signal), proposals }
}

/** Stores the proposals as an assistant message and accepts the first, the job stubbed. */
async function accept(
  user: User,
  conversationId: number,
  proposals: StoredAction[],
  options: { dispatchFails?: boolean } = {},
) {
  const message = await AssistantMessage.create({
    conversationId,
    role: AssistantRole.Assistant,
    content: 'Proposed.',
    actions: proposals,
  })
  const stub = stubDispatch(options.dispatchFails)
  try {
    const outcome = await answerAction(
      ActionDecision.Accept,
      { conversationId, messageId: message.id, index: 0 },
      user,
    )
    await message.refresh()
    return { outcome, sent: stub.sent, stored: message.actions?.[0] }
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
      app.container.restore(LanguageModels)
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

  test("a proof stops with the loop: the tool's signal kills its sandboxes", async ({ assert }) => {
    const { user, config, conversation } = await setup()
    fake.restore()
    fake = new FakeEvalSandboxes({
      answer: (command) => {
        if (command === SETUP_FILES) return { exitCode: 0, output: `${'a'.repeat(40)}\n` }
        // The solutions never end: only the signal stops the proof.
        if (command === SOLVE) return new Promise(() => {})
        return undefined
      },
    }).install()

    const started = Date.now()
    const { answer } = await call(
      user,
      conversation.id,
      'prove_convention_task',
      { agentConfigId: config.id, task: task('fix-sum') },
      PROVIDER,
      AbortSignal.timeout(200),
    )

    assert.isBelow(Date.now() - started, 2_000)
    assert.propertyVal(answer, 'problem', 'time_limit')
    assert.sameMembers(fake.killed, ['sbx-1', 'sbx-2', 'sbx-3'])
  })

  test('the reading before a drawing never proves a task', async ({ client, assert }) => {
    const { user, conversation } = await setup()
    await turnOn(user, FeatureFlagKey.DiagramAssistant)
    await turnOn(user, FeatureFlagKey.AssistantActions)
    const project = await Project.create({ userId: user.id, name: 'Shop' })
    const architecture = await Architecture.create({
      userId: user.id,
      projectId: project.id,
      title: 'Shop API',
      visibility: 'private',
    })
    const reading = toolCallingModel([{ text: 'Nothing to add.' }])
    useModel(reading)

    const read = await client
      .post(`/architectures/${architecture.id}/assistant/conversations/${conversation.id}/readings`)
      .headers(json)
      .loginAs(user)
      .json({ provider: PROVIDER, message: 'Draw the shop', locale: 'en' })

    read.assertStatus(200)
    const tools = reading.doGenerateCalls[0]?.tools?.map((tool) => tool.name) ?? []
    assert.include(tools, 'read_convention_test')
    assert.notInclude(tools, 'prove_convention_task')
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

  test('a cap raised since the card makes it changed, and the card shows the new one', async ({
    assert,
  }) => {
    const { user, config, conversation } = await setup()
    const item = task('fix-sum')
    await recordProof(conversation.id, taskFingerprint(item), PROOF)
    const capBefore = await evalCapUsd()
    try {
      const { proposals } = await call(user, conversation.id, 'plan_convention_test', {
        agentConfigId: config.id,
        tasks: [item],
      })
      assert.lengthOf(proposals, 1)
      assert.equal(JSON.parse(proposals[0]?.before ?? '{}').capUsd, capBefore)

      await saveEvalCapUsd(capBefore + 10)
      const { outcome, sent, stored } = await accept(user, conversation.id, proposals)

      assert.properties(outcome, ['conflict'])
      assert.equal((outcome as { conflict: { code: string } }).conflict.code, 'changed')
      assert.lengthOf(sent, 0)
      assert.equal(stored?.status, ActionStatus.Pending)
      assert.equal(JSON.parse(stored?.before ?? '{}').capUsd, capBefore + 10)
    } finally {
      await saveEvalCapUsd(capBefore)
      await freeLock(user.id)
    }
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

  test('a rerun keeps for its card what it would run and what it would cost', async ({
    assert,
  }) => {
    const { user, config, conversation } = await setup()
    await keep(config, [task('fix-sum')])

    const { proposals } = await call(user, conversation.id, 'rerun_convention_test', {
      agentConfigId: config.id,
      // What the model sends of it is never kept.
      shown: { trials: 1, estimate: null, capUsd: 0, maxTokens: 0 },
    })

    assert.lengthOf(proposals, 1)
    const shown = proposals[0]?.input.shown as { trials: number; capUsd: number }
    // The hand-written task and the kept one: two conditions, three attempts each.
    assert.equal(shown.trials, 2 * 2 * 3)
    assert.equal(shown.capUsd, await evalCapUsd())
    assert.equal(JSON.parse(proposals[0]?.before ?? '{}').capUsd, shown.capUsd)
  })

  test('a cap raised since a rerun card makes it changed', async ({ assert }) => {
    const { user, config, conversation } = await setup()
    await keep(config, [task('fix-sum')])
    const capBefore = await evalCapUsd()
    try {
      const { proposals } = await call(user, conversation.id, 'rerun_convention_test', {
        agentConfigId: config.id,
      })
      assert.lengthOf(proposals, 1)

      await saveEvalCapUsd(capBefore + 10)
      const { outcome, sent, stored } = await accept(user, conversation.id, proposals)

      assert.equal((outcome as { conflict: { code: string } }).conflict.code, 'changed')
      assert.lengthOf(sent, 0)
      assert.equal(JSON.parse(stored?.before ?? '{}').capUsd, capBefore + 10)
    } finally {
      await saveEvalCapUsd(capBefore)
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

  test('a plan replacing an active task says so and is destructive', async ({ assert }) => {
    const { user, config, conversation } = await setup()
    await keep(config, [task('fix-sum')])
    const item = task('fix-sum', READY, 'Fix the sum, again.')
    await recordProof(conversation.id, taskFingerprint(item), PROOF)

    const { proposals } = await call(user, conversation.id, 'plan_convention_test', {
      agentConfigId: config.id,
      tasks: [item],
    })

    assert.lengthOf(proposals, 1)
    assert.deepEqual(proposals[0]?.impact, { replacedConventionTasks: 1 })
    assert.isTrue(proposals[0]?.destructive)
  })

  test('a task stored with a new slug between proposal and accept makes it changed', async ({
    assert,
  }) => {
    const { user, config, conversation } = await setup()
    const item = task('fix-new')
    await recordProof(conversation.id, taskFingerprint(item), PROOF)
    const { proposals } = await call(user, conversation.id, 'plan_convention_test', {
      agentConfigId: config.id,
      tasks: [item],
    })
    assert.isFalse(proposals[0]?.destructive)

    await keep(config, [task('fix-new', READY, 'Another fix.')])
    const { outcome, sent } = await accept(user, conversation.id, proposals)

    assert.equal((outcome as { conflict: { code: string } }).conflict.code, 'changed')
    assert.lengthOf(sent, 0)
  })

  test('openai-codex is refused to prove, plan and rerun', async ({ assert }) => {
    const { user, config, conversation } = await setup()
    const item = task('fix-sum')
    await recordProof(conversation.id, taskFingerprint(item), PROOF)
    const codex = { kind: 'openai-codex', model: 'gpt-5.5' } as const

    for (const [name, input] of [
      ['prove_convention_task', { agentConfigId: config.id, task: item }],
      ['plan_convention_test', { agentConfigId: config.id, tasks: [item] }],
      ['rerun_convention_test', { agentConfigId: config.id }],
    ] as const) {
      const { answer, proposals } = await call(user, conversation.id, name, input, codex)
      assert.include(String(answer), 'ChatGPT subscription', name)
      assert.lengthOf(proposals, 0)
    }
    assert.lengthOf(fake.created, 0)
  })

  test('a busy account is refused at proposal and at accept', async ({ assert }) => {
    const { user, config, conversation } = await setup()
    const item = task('fix-sum')
    await recordProof(conversation.id, taskFingerprint(item), PROOF)
    const plan = { agentConfigId: config.id, tasks: [item] }
    try {
      assert.isTrue(await acquireEvalLock(user.id, 'harness', 'another-run'))
      const refused = await call(user, conversation.id, 'plan_convention_test', plan)
      assert.equal(refused.answer, CONVENTION_EVAL_BUSY.error.message)
      assert.lengthOf(refused.proposals, 0)

      await freeLock(user.id)
      const { proposals } = await call(user, conversation.id, 'plan_convention_test', plan)
      assert.lengthOf(proposals, 1)
      await acquireEvalLock(user.id, 'harness', 'another-run')
      const { outcome, stored, sent } = await accept(user, conversation.id, proposals)

      assert.properties(outcome, ['failed'])
      assert.equal(stored?.status, ActionStatus.Failed)
      assert.equal(stored?.failure, 'conflict')
      assert.lengthOf(sent, 0)
      // Refused in the savepoint: nothing it would have kept stays.
      assert.lengthOf(await ConventionEvalTask.query().where('agentConfigId', config.id), 0)
      assert.lengthOf(await ConventionEvalRun.query().where('agentConfigId', config.id), 0)
    } finally {
      await freeLock(user.id)
    }
  })

  test('a slot taken once the accept committed fails the action as unavailable', async ({
    assert,
  }) => {
    const { user, config, conversation } = await setup()
    const item = task('fix-sum')
    await recordProof(conversation.id, taskFingerprint(item), PROOF)
    const { proposals } = await call(user, conversation.id, 'plan_convention_test', {
      agentConfigId: config.id,
      tasks: [item],
    })
    // The slot is taken after `apply` read it free: only `afterCommit` finds it held.
    const exists = redis.exists.bind(redis)
    redis.exists = (async () => 0) as typeof redis.exists
    try {
      await acquireEvalLock(user.id, 'harness', 'another-run')
      const { outcome, stored, sent } = await accept(user, conversation.id, proposals)

      assert.equal((outcome as { failed: { code: string } }).failed.code, 'unavailable')
      assert.equal(stored?.status, ActionStatus.Failed)
      assert.equal(stored?.failure, 'unavailable')
      assert.isNull(stored?.result)
      assert.lengthOf(sent, 0)
      // The run it created is gone; the tasks it kept stay kept.
      assert.lengthOf(await ConventionEvalRun.query().where('agentConfigId', config.id), 0)
      assert.lengthOf(await ConventionEvalTask.query().where('agentConfigId', config.id), 1)
    } finally {
      redis.exists = exists
      await freeLock(user.id)
    }
  })

  test('a job that cannot be queued leaves the run failed and the slot free', async ({
    assert,
  }) => {
    const { user, config, conversation } = await setup()
    const item = task('fix-sum')
    await recordProof(conversation.id, taskFingerprint(item), PROOF)
    const { proposals } = await call(user, conversation.id, 'plan_convention_test', {
      agentConfigId: config.id,
      tasks: [item],
    })
    try {
      const { stored } = await accept(user, conversation.id, proposals, { dispatchFails: true })

      assert.equal(stored?.failure, 'unavailable')
      const run = await ConventionEvalRun.query().where('agentConfigId', config.id).firstOrFail()
      assert.equal(run.status, 'failed')
      assert.isTrue(await lockIsFree(user.id))
    } finally {
      await freeLock(user.id)
    }
  })

  test('a plan refused at accept keeps none of its tasks', async ({ assert }) => {
    const { user, config, conversation } = await setup()
    const item = task('fix-sum')
    await recordProof(conversation.id, taskFingerprint(item), PROOF)
    const { proposals } = await call(user, conversation.id, 'plan_convention_test', {
      agentConfigId: config.id,
      tasks: [item],
    })
    assert.lengthOf(proposals, 1)

    await deleteApiKey(user, PROVIDER.kind)
    const { outcome, stored, sent } = await accept(user, conversation.id, proposals)

    assert.properties(outcome, ['failed'])
    assert.equal(stored?.failure, 'conflict')
    assert.lengthOf(sent, 0)
    assert.lengthOf(await ConventionEvalTask.query().where('agentConfigId', config.id), 0)
    assert.lengthOf(await ConventionEvalRun.query().where('agentConfigId', config.id), 0)
  })

  test('a kept task of another configuration is not active here', async ({ assert }) => {
    const { user, config, conversation } = await setup()
    const second = await AgentConfig.create({
      userId: user.id,
      projectId: null,
      name: 'Backoffice',
      targets: ['generic'],
      revision: 1,
    })
    await AgentConfigReadyRule.create({
      agentConfigId: second.id,
      slot: READY.slot,
      rule: READY.rule,
      value: null,
    })
    const [elsewhere] = await keep(second, [task('fix-sum')])
    if (!elsewhere) throw new Error('nothing stored')

    const { answer, proposals } = await call(user, conversation.id, 'plan_convention_test', {
      agentConfigId: config.id,
      tasks: [],
      keep: [elsewhere.id],
    })

    assert.equal(answer, 'A task named is not an active task of these conventions.')
    assert.lengthOf(proposals, 0)
  })

  test('rerun refuses a retired task', async ({ assert }) => {
    const { user, config, conversation } = await setup()
    const [row] = await keep(config, [task('fix-sum')])
    if (!row) throw new Error('nothing stored')
    row.retiredAt = row.createdAt
    await row.save()

    const { answer, proposals } = await call(user, conversation.id, 'rerun_convention_test', {
      agentConfigId: config.id,
      taskIds: [row.id],
    })

    assert.equal(answer, 'A task named is not an active task of these conventions.')
    assert.lengthOf(proposals, 0)
  })

  test("the plan names the rules the assistant's tasks grade", async ({ assert }) => {
    const { user, config, own } = await setup()

    const plan = await planEval(config, PROVIDER, user, {
      fixed: await fixedTasksOf(config),
      generated: [
        { task: task('verb-names', { kind: 'own', ruleId: own.id }) },
        { task: task('fix-sum') },
      ],
    })

    assert.notProperty(plan, 'notFound')
    assert.deepEqual((plan as EvalPlan).rules, [
      { slot: READY.slot, rule: READY.rule },
      { slot: 'own', rule: String(own.id) },
    ])
  })

  test('read_convention_test answers the report of a run, bounded, never an output', async ({
    assert,
  }) => {
    const { user, config, conversation } = await setup()
    const run = await ConventionEvalRun.create({
      userId: user.id,
      agentConfigId: config.id,
      path: 'harness',
      agent: 'harness',
      providerKind: 'mistral',
      model: PROVIDER.model,
      status: 'done',
      failureReason: null,
      capUsd: 5,
      estimateLowUsd: null,
      estimateHighUsd: null,
      pricesCheckedOn: '2026-11-27',
      costUsd: 0.5,
      inputTokens: 0,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      trialCount: 2,
      configRevision: 1,
      catalogVersion: '0.19.0',
      startedAt: null,
      endedAt: null,
    })
    // Far more tasks and reasons than the answer may hold.
    for (let index = 0; index < 40; index++) {
      for (let attempt = 1; attempt <= 6; attempt++) {
        await ConventionEvalTrial.create({
          runId: run.id,
          taskId: `task-${String(index)}`,
          generatedTaskId: null,
          ruleSlot: READY.slot,
          ruleId: READY.rule,
          condition: attempt % 2 === 0 ? 'none' : 'full',
          attempt,
          successVerdict: 'pass',
          successReason: 'done',
          complianceVerdict: 'fail',
          complianceReason: `${String(attempt)} ${'why '.repeat(200)}`,
          errorReason: null,
          inputTokens: 0,
          cachedInputTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          costUsd: null,
          durationMs: 1,
          output: 'SECRET-OUTPUT the transcript',
        })
      }
    }

    const { answer } = await call(user, conversation.id, 'read_convention_test', {
      runId: run.id,
    })

    const text = JSON.stringify(answer)
    assert.isAtMost(text.length, READ_CONVENTION_TEST_LIMITS.maxChars)
    assert.notInclude(text, 'SECRET-OUTPUT')
    const read = answer as {
      run: { status: string }
      report: { tasks: unknown[] }
      omittedTasks: number
    }
    assert.equal(read.run.status, 'done')
    assert.isAbove(read.report.tasks.length, 0)
    assert.equal(read.report.tasks.length + read.omittedTasks, 40)

    const other = await makeUser()
    await turnOn(other)
    const theirs = await AssistantConversation.create({ userId: other.id, title: '' })
    const refused = await call(other, theirs.id, 'read_convention_test', { runId: run.id })
    assert.equal(refused.answer, NOT_FOUND_SENTENCE)
  })

  test('a plan keeps for its card what it would run and what it would cost', async ({ assert }) => {
    const { user, config, own, conversation } = await setup()
    const [kept] = await keep(config, [task('fix-product')])
    if (!kept) throw new Error('nothing stored')
    const item = task('verb-names', { kind: 'own', ruleId: own.id })
    await recordProof(conversation.id, taskFingerprint(item), PROOF)

    const { proposals } = await call(user, conversation.id, 'plan_convention_test', {
      agentConfigId: config.id,
      tasks: [item],
      keep: [kept.id],
      // What the model sends of it is never kept.
      shown: {
        trials: 1,
        estimate: null,
        capUsd: 0,
        maxTokens: 0,
        proofs: {},
        kept: [],
        ownRules: {},
      },
    })

    assert.lengthOf(proposals, 1)
    const shown = proposals[0]?.input.shown as {
      trials: number
      capUsd: number
      proofs: Record<string, TaskProof>
      kept: { id: number; slug: string; proof: TaskProof | null }[]
      ownRules: Record<string, string>
    }
    // The hand-written task, the new one and the kept one: two conditions, three attempts each.
    assert.equal(shown.trials, 3 * 2 * 3)
    assert.isAbove(shown.capUsd, 0)
    assert.deepEqual(shown.proofs, { 'verb-names': PROOF })
    assert.deepEqual(
      shown.kept.map((row) => [row.id, row.slug, row.proof]),
      [[kept.id, 'fix-product', PROOF]],
    )
    assert.deepEqual(shown.ownRules, { [String(own.id)]: own.text })
  })
})
