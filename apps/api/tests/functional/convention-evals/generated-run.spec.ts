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
import { CAPTURE, GRADE_SCRIPTS, SETUP_FILES } from '#app/convention-evals/services/eval-commands'
import { storeTasks } from '#app/convention-evals/services/task-store'
import {
  clashingPath,
  type RunConventionEvalJobData,
  ruleTextOf,
} from '#app/jobs/run-convention-eval_job'
import LanguageModels from '#app/llm/services/language-models'
import type User from '#app/users/models/user'
import {
  CANARY,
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

const WORK =
  'commit 1234567\n    feat: add double\ndiff --git a/src/math.js b/src/math.js\n+export const double = (n) => n * 2\n'

/**
 * The run's model: the trial's loop ends at once with `Done.`; the opinion (a structured-output
 * call) answers `opinion`, or throws `opinion` when it is an Error. `trialTokens` is what each
 * trial call reports as input. `opinionPrompts` keeps the prompt of every opinion call.
 */
function runModel(
  options: { opinion?: Record<string, unknown> | Error; trialTokens?: number; trial?: Error } = {},
) {
  const opinionPrompts: string[] = []
  const usage = (input: number) => ({
    inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 10, text: 10, reasoning: undefined },
  })
  const model = new MockLanguageModelV4({
    doGenerate: async (call) => {
      if (call.responseFormat?.type === 'json') {
        opinionPrompts.push(JSON.stringify(call.prompt))
        if (options.opinion instanceof Error) throw options.opinion
        const answer = options.opinion ?? {
          taskDone: 'yes',
          ruleFollowed: 'yes',
          reasons: 'It added double.',
          evidence: ['export const double'],
        }
        return {
          content: [{ type: 'text', text: JSON.stringify(answer) }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: usage(1000),
          warnings: [],
        }
      }
      if (options.trial) throw options.trial
      return {
        content: [{ type: 'text', text: 'Done.' }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: usage(options.trialTokens ?? 10),
        warnings: [],
      }
    },
  })
  return { model, opinionPrompts }
}

/** Sandboxes that set a generated task's repository up and capture `work` from it. */
const captureSandboxes = (work: string = WORK) =>
  new FakeEvalSandboxes({
    answer: (command) => {
      if (command === SETUP_FILES) return { exitCode: 0, output: `Initialized\n${BASE}\n` }
      if (command === CAPTURE) return { exitCode: 0, output: work }
      return undefined
    },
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

  test('a mixed run grades fixed trials and keeps the work and an opinion of generated ones', async ({
    client,
    assert,
  }) => {
    const sandboxes = captureSandboxes().install()
    try {
      const user = await makeUser()
      await turnOn(user)
      const configId = await makeConfig(client, user, 'commits')
      const { rule, row } = await ownTask(configId)
      const { model, opinionPrompts } = runModel()
      useModel(model)
      const { response, sent } = await startWith(client, user, configId, [row.id])
      response.assertStatus(202)

      const { run, trials } = await runJob(sent[0] as RunConventionEvalJobData)

      assert.equal(run.status, EvalRunStatus.Done)
      assert.lengthOf(trials, 4)
      const mine = trials.filter((trial) => trial.generatedTaskId === row.id)
      assert.lengthOf(mine, 2)
      assert.isTrue(mine.every((trial) => trial.ruleSlot === 'own'))
      assert.isTrue(mine.every((trial) => trial.ruleId === String(rule.id)))
      assert.isTrue(mine.every((trial) => trial.taskId === 'verb-names'))
      // No script verdict: the work and the model's opinion, for the owner to judge.
      assert.isTrue(mine.every((trial) => trial.successVerdict === null))
      assert.isTrue(mine.every((trial) => trial.complianceVerdict === null))
      assert.isTrue(mine.every((trial) => trial.errorReason === null))
      assert.isTrue(mine.every((trial) => trial.output === 'Done.\n'))
      assert.isTrue(mine.every((trial) => trial.work === WORK))
      assert.isTrue(mine.every((trial) => trial.opinionFailure === null))
      for (const trial of mine) {
        assert.deepEqual(trial.opinion, {
          taskDone: 'yes',
          ruleFollowed: 'yes',
          reasons: 'It added double.',
          evidence: ['export const double'],
        })
      }
      // The opinion reads the own rule's text and the task's instruction.
      assert.lengthOf(opinionPrompts, 2)
      assert.isTrue(
        opinionPrompts.every(
          (prompt) => prompt.includes(rule.text) && prompt.includes('doubles a number'),
        ),
      )
      const fixed = trials.filter((trial) => trial.generatedTaskId === null)
      assert.lengthOf(fixed, 2)
      assert.isTrue(fixed.every((trial) => trial.ruleSlot === 'git.commit-messages'))
      assert.isTrue(fixed.every((trial) => trial.successVerdict === 'pass'))
      assert.isTrue(fixed.every((trial) => trial.work === null && trial.opinion === null))

      // One sandbox per trial; the generated ones built from their files and captured as root,
      // no script uploaded or run.
      assert.lengthOf(sandboxes.created, 4)
      assert.lengthOf(sandboxes.killed, 4)
      const setups = sandboxes.runs.filter((item) => item.command === SETUP_FILES)
      assert.lengthOf(setups, 2)
      // Conventional Commits renders a Git hook: `full` turns the hooks on, `none` has none.
      assert.lengthOf(
        setups.filter((item) => item.envs.HOOKS === '1'),
        1,
      )
      const captures = sandboxes.runs.filter((item) => item.command === CAPTURE)
      assert.lengthOf(captures, 2)
      assert.isTrue(
        captures.every((item) => item.user === 'root' && item.envs.BASE_COMMIT === BASE),
      )
      assert.lengthOf(
        sandboxes.runs.filter((item) => item.command === GRADE_SCRIPTS),
        0,
      )
      assert.lengthOf(
        sandboxes.uploads.filter((upload) => upload.path === EVAL_SANDBOX_PATHS.scriptArchive),
        0,
      )
      // `full` gets the configuration's files with the task's; `none` the task's alone.
      const archives = sandboxes.uploads
        .filter((upload) => upload.path === EVAL_SANDBOX_PATHS.filesArchive)
        .map((upload) => archiveNames(upload.data))
      assert.lengthOf(archives, 2)
      assert.isTrue(archives.every((names) => names.includes('src/math.js')))
      assert.lengthOf(
        archives.filter((names) => names.includes('AGENTS.md')),
        1,
      )
    } finally {
      sandboxes.restore()
    }
  })

  /** Runs the configuration's one generated task (no hand-written one) with `model`. */
  async function runGenerated(
    client: Parameters<typeof makeConfig>[0],
    model: ReturnType<typeof runModel>['model'],
  ) {
    const user = await makeUser()
    await turnOn(user)
    const configId = await makeConfig(client, user, 'none')
    const { row } = await ownTask(configId)
    useModel(model)
    const { response, sent } = await startWith(client, user, configId, [row.id])
    response.assertStatus(202)
    return runJob(sent[0] as RunConventionEvalJobData)
  }

  test("the opinion's tokens count in the trial's and the run's", async ({ client, assert }) => {
    const sandboxes = captureSandboxes().install()
    try {
      const { model } = runModel()
      const { run, trials } = await runGenerated(client, model)

      assert.equal(run.status, EvalRunStatus.Done)
      assert.lengthOf(trials, 2)
      // Each trial: its loop's 10 input tokens and its opinion's 1000.
      assert.isTrue(trials.every((trial) => trial.inputTokens === 1010))
      assert.equal(run.inputTokens, 2020)
      assert.equal(run.outputTokens, 40)
    } finally {
      sandboxes.restore()
    }
  })

  test('an opinion that fails leaves the trial without one and the run done', async ({
    client,
    assert,
  }) => {
    const sandboxes = captureSandboxes().install()
    try {
      const { model } = runModel({ opinion: new Error('provider down') })
      const { run, trials } = await runGenerated(client, model)

      assert.equal(run.status, EvalRunStatus.Done)
      assert.lengthOf(trials, 2)
      assert.isTrue(trials.every((trial) => trial.opinion === null))
      assert.isTrue(trials.every((trial) => typeof trial.opinionFailure === 'string'))
      assert.isTrue(trials.every((trial) => trial.work === WORK && trial.errorReason === null))
    } finally {
      sandboxes.restore()
    }
  })

  test('a work holding a secret stores the trial leaked with nothing of it', async ({
    client,
    assert,
  }) => {
    const sandboxes = captureSandboxes(`${WORK}+const key = '${CANARY}'\n`).install()
    try {
      const { model } = runModel()
      const { run, trials } = await runGenerated(client, model)

      assert.equal(run.status, EvalRunStatus.Leaked)
      assert.isAtLeast(trials.length, 1)
      assert.isTrue(trials.some((trial) => trial.errorReason === EvalFailureReason.Leaked))
      for (const trial of trials) {
        assert.isNull(trial.output)
        assert.isNull(trial.work)
        assert.isNull(trial.opinion)
      }
    } finally {
      sandboxes.restore()
    }
  })

  test("an opinion's reasons holding a secret store the trial leaked", async ({
    client,
    assert,
  }) => {
    const sandboxes = captureSandboxes().install()
    try {
      const { model } = runModel({
        opinion: {
          taskDone: 'yes',
          ruleFollowed: 'no',
          reasons: `It wrote ${CANARY}.`,
          evidence: ['export const double'],
        },
      })
      const { run, trials } = await runGenerated(client, model)

      assert.equal(run.status, EvalRunStatus.Leaked)
      assert.isTrue(trials.every((trial) => trial.opinion === null && trial.work === null))
    } finally {
      sandboxes.restore()
    }
  })

  test('past the cap, no opinion is asked for', async ({ client, assert }) => {
    const sandboxes = captureSandboxes().install()
    try {
      // A billion input tokens a trial passes any cap the instance may set.
      const { model, opinionPrompts } = runModel({ trialTokens: 1_000_000_000 })
      const { run, trials } = await runGenerated(client, model)

      assert.equal(run.status, EvalRunStatus.Cancelled)
      assert.equal(run.failureReason, EvalFailureReason.CapReached)
      assert.lengthOf(opinionPrompts, 0)
      assert.isAtLeast(trials.length, 1)
      assert.isTrue(trials.every((trial) => trial.opinion === null))
      assert.isTrue(trials.every((trial) => trial.opinionFailure === EvalFailureReason.CapReached))
    } finally {
      sandboxes.restore()
    }
  })

  test('a run whose every trial left no transcript fails', async ({ client, assert }) => {
    const sandboxes = captureSandboxes().install()
    try {
      const { model, opinionPrompts } = runModel({ trial: new Error('provider down') })
      const { run, trials } = await runGenerated(client, model)

      assert.equal(run.status, EvalRunStatus.Failed)
      assert.lengthOf(trials, 2)
      assert.isTrue(trials.every((trial) => trial.output === null))
      // Nothing to give an opinion on.
      assert.lengthOf(opinionPrompts, 0)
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
      assert.equal((await ConventionEvalRun.findOrFail(response.body().runId)).trialCount, 4)
      await rule.delete()

      const { run, trials } = await runJob(sent[0] as RunConventionEvalJobData)

      // The hand-written task alone: both conditions, every attempt.
      assert.equal(run.trialCount, 2)
      assert.lengthOf(trials, 2)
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
    assert.equal(run.trialCount, 4)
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
    assert.equal(withTasks.body().trials, 2)
    assert.isNotNull(withTasks.body().estimate)

    ;(await plan([row.id + 1000])).assertStatus(422)
    ;(await plan([0])).assertStatus(422)
  })

  test("the opinion reads a rule's text as the configuration holds it", ({ assert }) => {
    const held = [{ slot: 'git.commit-messages', rule: 'conventional', value: null }]
    const ready = { kind: 'ready', slot: 'git.commit-messages', rule: 'conventional' } as const
    assert.match(ruleTextOf(ready, held, new Map()), /^Write commit messages as Conventional/)
    assert.equal(
      ruleTextOf({ kind: 'own', ruleId: 7 }, [], new Map([[7, 'Use verbs.']])),
      'Use verbs.',
    )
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
