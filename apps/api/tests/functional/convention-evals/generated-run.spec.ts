/**
 * A convention test that runs the assistant's tasks: each in a sandbox built from its files (and,
 * in `full`, the configuration's), graded there by its own scripts, alongside the hand-written
 * ones. Nothing here reaches E2B or a provider.
 */
import { gunzipSync } from 'node:zlib'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import {
  type GeneratedRule,
  type GeneratedTask,
  Polarity,
  Verdict,
} from '@coreloom-uml/catalog/evals'
import { MockLanguageModelV4 } from '@coreloom-uml/llm/testing'
import { test } from '@japa/runner'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigRule from '#app/agent-configs/models/agent-config-rule'
import { EvalFailureReason, EvalRunStatus } from '#app/convention-evals/constants/convention-evals'
import { EVAL_SANDBOX_PATHS } from '#app/convention-evals/constants/eval-sandbox'
import type { TaskProof } from '#app/convention-evals/constants/task-proof'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import type ConventionEvalTask from '#app/convention-evals/models/convention-eval-task'
import { GRADE_SCRIPTS, SETUP_FILES } from '#app/convention-evals/services/eval-commands'
import { storeTasks } from '#app/convention-evals/services/task-store'
import { clashingPath, type RunConventionEvalJobData } from '#app/jobs/run-convention-eval_job'
import LanguageModels from '#app/llm/services/language-models'
import type User from '#app/users/models/user'
import {
  freeLock,
  json,
  makeConfig,
  makeUser,
  mistral,
  runJob,
  stubDispatch,
  turnOn,
  useModel,
} from '#tests/helpers/convention-evals'
import { FakeEvalSandboxes } from '#tests/helpers/fake-eval-sandbox'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

const BASE = 'b'.repeat(40)
const PASS = { verdict: Verdict.Pass, reason: 'ok' }
const PROOF: TaskProof = {
  holds: true,
  untouched: Verdict.Fail,
  reference: { success: PASS, compliance: PASS },
  violation: { success: PASS, compliance: { verdict: Verdict.Fail, reason: 'broke it' } },
  problem: null,
}

const generated = (rule: GeneratedRule): GeneratedTask => ({
  id: 'verb-names',
  rule,
  polarity: Polarity.Applies,
  instruction: 'Add a function that doubles a number to src/math.js.',
  files: { 'src/math.js': 'export const half = (n) => n / 2\n' },
  success: 'grep -q double src/math.js',
  compliance: 'grep -qE "export const [a-z]+[A-Z]" src/math.js',
  reference: 'echo reference',
  violation: 'echo violation',
})

/** A model that answers at once, with a tiny usage. */
const DONE = () =>
  new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: 'text', text: 'Done.' }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 10, text: 10, reasoning: undefined },
      },
      warnings: [],
    }),
  })

/** An own rule of the configuration and a kept task that grades it. */
async function ownTask(configId: number) {
  const config = await AgentConfig.findOrFail(configId)
  const rule = await AgentConfigRule.create({
    agentConfigId: configId,
    section: 'Code style',
    text: 'Name every exported function with a verb.',
    source: 'manual',
    position: 0,
  })
  const [row] = await db.transaction((trx) =>
    storeTasks(config, [{ task: generated({ kind: 'own', ruleId: rule.id }), proof: PROOF }], trx),
  )
  return { rule, row: row as ConventionEvalTask }
}

async function startWith(
  client: Parameters<typeof makeConfig>[0],
  user: User,
  configId: number,
  taskIds: number[],
) {
  const stub = stubDispatch()
  try {
    const response = await client
      .post(`/agent-configs/${configId}/evals`)
      .headers(json)
      .loginAs(user)
      .json({ provider: mistral, taskIds })
    return { response, sent: stub.sent }
  } finally {
    stub.restore()
  }
}

/** The files of a gzipped tarball, by name (enough for the small archives the specs make). */
const archiveNames = (data: Buffer) => gunzipSync(data).toString('latin1')

test.group('Convention tests - the assistant tasks', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.teardown(() => app.container.restore(LanguageModels))

  test('a mixed run grades fixed and generated trials', async ({ client, assert }) => {
    const sandboxes = new FakeEvalSandboxes({
      answer: (command) => {
        if (command === SETUP_FILES) return { exitCode: 0, output: `Initialized\n${BASE}\n` }
        if (command === GRADE_SCRIPTS) {
          const codes = {
            success: { code: 0, output: 'doubled' },
            compliance: { code: 1, output: 'half is not a verb' },
          }
          return { exitCode: 0, output: `${JSON.stringify(codes)}\n` }
        }
        return undefined
      },
    }).install()
    try {
      const user = await makeUser()
      await turnOn(user)
      const configId = await makeConfig(client, user, 'commits')
      const { rule, row } = await ownTask(configId)
      useModel(DONE())
      const { response, sent } = await startWith(client, user, configId, [row.id])
      response.assertStatus(202)

      const { run, trials } = await runJob(sent[0] as RunConventionEvalJobData)

      assert.equal(run.status, EvalRunStatus.Done)
      assert.lengthOf(trials, 12)
      const mine = trials.filter((trial) => trial.generatedTaskId === row.id)
      assert.lengthOf(mine, 6)
      assert.isTrue(mine.every((trial) => trial.ruleSlot === 'own'))
      assert.isTrue(mine.every((trial) => trial.ruleId === String(rule.id)))
      assert.isTrue(mine.every((trial) => trial.taskId === 'verb-names'))
      assert.isTrue(mine.every((trial) => trial.successVerdict === 'pass'))
      assert.isTrue(mine.every((trial) => trial.complianceVerdict === 'fail'))
      assert.isTrue(mine.every((trial) => trial.complianceReason === 'half is not a verb'))
      const fixed = trials.filter((trial) => trial.generatedTaskId === null)
      assert.lengthOf(fixed, 6)
      assert.isTrue(fixed.every((trial) => trial.ruleSlot === 'git.commit-messages'))

      // One sandbox per trial; the generated ones built from their files, the graders uploaded
      // and run as root.
      assert.lengthOf(sandboxes.created, 12)
      assert.lengthOf(sandboxes.killed, 12)
      const setups = sandboxes.runs.filter((item) => item.command === SETUP_FILES)
      assert.lengthOf(setups, 6)
      // Conventional Commits renders a Git hook: `full` turns the hooks on, `none` has none.
      assert.lengthOf(
        setups.filter((item) => item.envs.HOOKS === '1'),
        3,
      )
      const grades = sandboxes.runs.filter((item) => item.command === GRADE_SCRIPTS)
      assert.lengthOf(grades, 6)
      assert.isTrue(grades.every((item) => item.user === 'root' && item.envs.BASE_COMMIT === BASE))
      const scripts = sandboxes.uploads.filter(
        (upload) => upload.path === EVAL_SANDBOX_PATHS.scriptArchive,
      )
      assert.lengthOf(scripts, 6)
      assert.isTrue(scripts.every((upload) => upload.user === 'root'))
      // `full` gets the configuration's files with the task's; `none` the task's alone.
      const archives = sandboxes.uploads
        .filter((upload) => upload.path === EVAL_SANDBOX_PATHS.filesArchive)
        .map((upload) => archiveNames(upload.data))
      assert.lengthOf(archives, 6)
      assert.isTrue(archives.every((names) => names.includes('src/math.js')))
      assert.lengthOf(
        archives.filter((names) => names.includes('AGENTS.md')),
        3,
      )
    } finally {
      sandboxes.restore()
    }
  })

  test('a run whose kept tasks all lost their rule fails nothing_to_test without opening a sandbox', async ({
    client,
    assert,
  }) => {
    const sandboxes = new FakeEvalSandboxes().install()
    try {
      const user = await makeUser()
      await turnOn(user)
      const configId = await makeConfig(client, user, 'none')
      const { rule, row } = await ownTask(configId)
      useModel(DONE())
      const { response, sent } = await startWith(client, user, configId, [row.id])
      response.assertStatus(202)
      await rule.delete()

      const { run, trials } = await runJob(sent[0] as RunConventionEvalJobData)

      assert.equal(run.status, EvalRunStatus.Failed)
      assert.equal(run.failureReason, EvalFailureReason.NothingToTest)
      assert.lengthOf(trials, 0)
      assert.lengthOf(sandboxes.created, 0)
      assert.deepEqual(run.skippedTasks, [
        { taskId: row.id, slug: 'verb-names', reason: 'rule_gone' },
      ])
    } finally {
      sandboxes.restore()
    }
  })

  test('a run counts only the trials it schedules once its skipped tasks are known', async ({
    client,
    assert,
  }) => {
    const sandboxes = new FakeEvalSandboxes({
      answer: (command) =>
        command === SETUP_FILES ? { exitCode: 0, output: `Initialized\n${BASE}\n` } : undefined,
    }).install()
    try {
      const user = await makeUser()
      await turnOn(user)
      const configId = await makeConfig(client, user, 'commits')
      const { rule, row } = await ownTask(configId)
      useModel(DONE())
      const { response, sent } = await startWith(client, user, configId, [row.id])
      response.assertStatus(202)
      assert.equal((await ConventionEvalRun.findOrFail(response.body().runId)).trialCount, 12)
      await rule.delete()

      const { run, trials } = await runJob(sent[0] as RunConventionEvalJobData)

      // The hand-written task alone: both conditions, every attempt.
      assert.equal(run.trialCount, 6)
      assert.lengthOf(trials, 6)
    } finally {
      sandboxes.restore()
    }
  })

  test('POST /agent-configs/:id/evals with taskIds runs those tasks', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await turnOn(user)
    const configId = await makeConfig(client, user, 'commits')
    const { row } = await ownTask(configId)

    const unknown = await startWith(client, user, configId, [row.id + 1000])
    unknown.response.assertStatus(422)
    assert.lengthOf(unknown.sent, 0)

    const { response, sent } = await startWith(client, user, configId, [row.id])
    response.assertStatus(202)
    const run = await ConventionEvalRun.findOrFail(response.body().runId)
    await run.load('tasks')
    assert.deepEqual(
      run.tasks.map((task) => task.id),
      [row.id],
    )
    // The fixed task and the generated one, both conditions, every attempt.
    assert.equal(run.trialCount, 12)
    assert.lengthOf(sent, 1)
    await freeLock(user.id)
  })

  test('GET /agent-configs/:id/evals/plan with taskIds plans those tasks', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await turnOn(user)
    // No ready-made rule with a hand-written task: only the assistant's.
    const configId = await makeConfig(client, user, 'none')
    const { row } = await ownTask(configId)
    // The query as the web's client writes it: `taskIds[]=` once per id.
    const plan = (taskIds: number[] = []) =>
      client
        .get(
          `/agent-configs/${configId}/evals/plan?${[
            `kind=${mistral.kind}`,
            `model=${mistral.model}`,
            ...taskIds.map((id) => `taskIds[]=${String(id)}`),
          ].join('&')}`,
        )
        .headers(json)
        .loginAs(user)

    const alone = await plan()
    alone.assertStatus(200)
    assert.equal(alone.body().refusal, 'no_testable_rule')
    // The kept tasks the screen plans and starts with, whatever was asked.
    assert.deepEqual(alone.body().keptTaskIds, [row.id])
    assert.notProperty(alone.body(), 'testable')

    const withTasks = await plan([row.id])
    withTasks.assertStatus(200)
    assert.isNull(withTasks.body().refusal)
    // The generated task alone, both conditions, every attempt.
    assert.equal(withTasks.body().trials, 6)
    assert.isNotNull(withTasks.body().estimate)

    ;(await plan([row.id + 1000])).assertStatus(422)
    ;(await plan([0])).assertStatus(422)
  })

  test('a task whose files clash with the rendered conventions is refused before any sandbox', async ({
    assert,
  }) => {
    const files = { 'AGENTS.md': '# x', '.githooks/commit-msg': 'exit 0', 'docs/a.md': 'a' }
    assert.equal(clashingPath({ 'src/a.js': '' }, files), null)
    assert.equal(clashingPath({ 'AGENTS.md/x': '' }, files), 'AGENTS.md/x')
    assert.equal(clashingPath({ docs: '' }, files), 'docs')
    assert.equal(clashingPath({ '.githooks/commit-msg': '' }, files), '.githooks/commit-msg')
  })
})
