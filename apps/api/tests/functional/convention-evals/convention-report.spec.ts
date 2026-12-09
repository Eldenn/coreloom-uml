/**
 * The report of a convention test: per task its rule and instruction, the owner's verdicts per
 * condition and what the conventions changed, the tasks left out, and the change from the newest
 * fully judged run of the same tasks. Reads the stored rows only; the opinion is never counted.
 */
import db from '@adonisjs/lucid/services/db'
import { EVAL_TASKS, type GeneratedTask, Polarity } from '@coreloom-uml/catalog/evals'
import type { TrialOpinion } from '@coreloom-uml/llm'
import { test } from '@japa/runner'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigRule from '#app/agent-configs/models/agent-config-rule'
import { EvalRunStatus } from '#app/convention-evals/constants/convention-evals'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import type ConventionEvalTask from '#app/convention-evals/models/convention-eval-task'
import ConventionEvalTrial from '#app/convention-evals/models/convention-eval-trial'
import { conventionReport } from '#app/convention-evals/services/convention-report'
import { storeTasks } from '#app/convention-evals/services/task-store'
import type { OwnerVerdict } from '#app/convention-evals/services/trial-verdict'
import User from '#app/users/models/user'

const FIXED = 'commit-messages-conventional'

const generated = (ruleId: number, id = 'verb-names'): GeneratedTask => ({
  id,
  rule: { kind: 'own', ruleId },
  polarity: Polarity.Applies,
  instruction: 'Add a function that doubles a number to src/math.js.',
  files: { 'src/math.js': 'export const half = (n) => n / 2\n' },
  followed: 'The new function is named with a verb.',
  broken: 'The new function is named with a noun.',
})

async function setup() {
  const user = await User.create({
    email: `report-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  const config = await AgentConfig.create({
    userId: user.id,
    projectId: null,
    name: 'Reported',
    targets: ['generic'],
    notes: null,
    revision: 1,
  })
  const rule = await AgentConfigRule.create({
    agentConfigId: config.id,
    section: 'Code style',
    text: 'Name every exported function with a verb.',
    source: 'manual',
    position: 0,
  })
  return { user, config, rule }
}

async function keep(config: AgentConfig, task: GeneratedTask): Promise<ConventionEvalTask> {
  const [row] = await db.transaction((trx) => storeTasks(config, [task], trx))
  return row as ConventionEvalTask
}

function makeRun(
  config: AgentConfig,
  status: EvalRunStatus = EvalRunStatus.Done,
  provider: Pick<ConventionEvalRun, 'providerKind' | 'model'> = {
    providerKind: 'mistral',
    model: 'mistral-small-2603',
  },
) {
  return ConventionEvalRun.create({
    userId: config.userId,
    agentConfigId: config.id,
    path: 'harness',
    agent: 'harness',
    ...provider,
    status,
    failureReason: null,
    capUsd: 5,
    estimateLowUsd: null,
    estimateHighUsd: null,
    pricesCheckedOn: '2026-11-27',
    costUsd: null,
    inputTokens: 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    trialCount: 12,
    configRevision: 1,
    catalogVersion: '0.19.0',
    startedAt: null,
    endedAt: null,
  })
}

/** A trial to store: its verdict (null: waiting), or `leaked` (no output, no verdict possible). */
type Judged = OwnerVerdict | null | 'leaked'

const yes: OwnerVerdict = { taskDone: 'yes', ruleFollowed: 'yes' }
const broke: OwnerVerdict = { taskDone: 'yes', ruleFollowed: 'no' }
const na: OwnerVerdict = { taskDone: 'no', ruleFollowed: 'not_applicable' }
const unusable: OwnerVerdict = { unusable: true }

const opinionOf = (ruleFollowed: TrialOpinion['ruleFollowed']): TrialOpinion => ({
  taskDone: 'yes',
  ruleFollowed,
  reasons: 'read',
  evidence: ['the agent said things'],
})

/** One trial per verdict given, attempts counted per condition. */
async function trials(
  run: ConventionEvalRun,
  task: { slug: string; row: ConventionEvalTask | null; slot: string; rule: string },
  condition: 'none' | 'full',
  verdicts: Judged[],
  opinion: TrialOpinion | null = null,
) {
  for (const [index, verdict] of verdicts.entries()) {
    const leaked = verdict === 'leaked'
    await ConventionEvalTrial.create({
      runId: run.id,
      taskId: task.slug,
      generatedTaskId: task.row?.id ?? null,
      ruleSlot: task.slot,
      ruleId: task.rule,
      condition,
      attempt: index + 1,
      successVerdict: null,
      successReason: null,
      complianceVerdict: null,
      complianceReason: null,
      errorReason: leaked ? 'leaked' : null,
      inputTokens: 0,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      costUsd: null,
      durationMs: 1,
      output: leaked ? null : 'the agent said things',
      opinion: leaked ? null : opinion,
      ownerVerdict: leaked ? null : verdict,
    })
  }
}

const fixed = { slug: FIXED, row: null, slot: 'git.commit-messages', rule: 'conventional' }

test.group('Convention tests - the report', () => {
  test('counts the verdicts, what the conventions change and the tasks left out', async ({
    assert,
  }) => {
    const { config, rule } = await setup()
    const row = await keep(config, generated(rule.id))
    const run = await makeRun(config)
    await run.related('tasks').attach([row.id])
    run.skippedTasks = [{ taskId: 999, slug: 'gone-task', reason: 'rule_gone' }]
    await run.save()
    const own = { slug: row.slug, row, slot: 'own', rule: String(rule.id) }
    await trials(run, fixed, 'none', [broke, broke, yes])
    await trials(run, fixed, 'full', [yes, yes, yes])
    await trials(run, own, 'none', [broke, na, unusable])
    await trials(run, own, 'full', [yes, null, 'leaked'])

    const report = await conventionReport(run)

    assert.lengthOf(report.tasks, 2)
    const [first, second] = report.tasks
    assert.equal(first?.id, FIXED)
    assert.equal(first?.source, 'fixed')
    assert.isNull(first?.rowId)
    assert.deepEqual(first?.rule, { slot: 'git.commit-messages', rule: 'conventional', text: null })
    assert.equal(first?.instruction, EVAL_TASKS.find((task) => task.id === FIXED)?.instruction)
    assert.deepEqual([first?.followed, first?.broken], [null, null])
    assert.deepEqual(first?.byCondition.none.counts, {
      ruleJudged: 3,
      ruleFollowed: 1,
      taskJudged: 3,
      taskDone: 3,
    })
    assert.deepEqual(first?.byCondition.full.counts, {
      ruleJudged: 3,
      ruleFollowed: 3,
      taskJudged: 3,
      taskDone: 3,
    })
    assert.lengthOf(first?.byCondition.none.trials ?? [], 3)
    assert.deepEqual(first?.byCondition.none.trials[0]?.verdict, broke)
    assert.closeTo(first?.delta.ruleFollowed ?? 0, 2 / 3, 1e-9)
    assert.equal(first?.delta.taskDone, 0)

    assert.equal(second?.id, 'verb-names')
    assert.equal(second?.source, 'generated')
    assert.equal(second?.rowId, row.id)
    assert.deepEqual(second?.rule, { slot: 'own', rule: String(rule.id), text: rule.text })
    assert.deepEqual(
      [second?.followed, second?.broken],
      ['The new function is named with a verb.', 'The new function is named with a noun.'],
    )
    // `unusable` is out of both rates, `not_applicable` out of the rule's.
    assert.deepEqual(second?.byCondition.none.counts, {
      ruleJudged: 1,
      ruleFollowed: 0,
      taskJudged: 2,
      taskDone: 1,
    })
    assert.equal(second?.byCondition.none.unusable, 1)
    assert.equal(second?.byCondition.none.notApplicable, 1)
    assert.equal(second?.byCondition.none.waiting, 0)
    // The leaked trial takes no verdict, so it does not wait.
    assert.equal(second?.byCondition.full.waiting, 1)
    assert.closeTo(second?.delta.ruleFollowed ?? 0, 1, 1e-9)

    assert.deepEqual(report.skipped, [{ id: 'gone-task', state: 'rule_gone' }])
    assert.deepEqual(report.totals, {
      trials: 12,
      errors: 1,
      waiting: 1,
      none: { ruleJudged: 4, ruleFollowed: 1, taskJudged: 5, taskDone: 4 },
      full: { ruleJudged: 4, ruleFollowed: 4, taskJudged: 4, taskDone: 4 },
    })
    assert.isFalse(report.fullyJudged)
    assert.isNull(report.previous)
  })

  test('the opinions are carried, never counted', async ({ assert }) => {
    const { config } = await setup()
    const agrees = await makeRun(config)
    await trials(agrees, fixed, 'none', [broke], opinionOf('no'))
    await trials(agrees, fixed, 'full', [yes], opinionOf('yes'))
    const disagrees = await makeRun(config)
    await trials(disagrees, fixed, 'none', [broke], opinionOf('yes'))
    await trials(disagrees, fixed, 'full', [yes], null)

    const [a, b] = [await conventionReport(agrees), await conventionReport(disagrees)]

    assert.deepEqual(a.totals, b.totals)
    assert.deepEqual(a.tasks[0]?.delta, b.tasks[0]?.delta)
    assert.equal(a.fullyJudged, b.fullyJudged)
    assert.deepEqual(a.tasks[0]?.byCondition.none.trials[0]?.opinion, opinionOf('no'))
    assert.deepEqual(b.tasks[0]?.byCondition.none.trials[0]?.opinion, opinionOf('yes'))
  })

  test('a run whose trials that can take a verdict all have one is fully judged', async ({
    assert,
  }) => {
    const { config } = await setup()
    const run = await makeRun(config)
    await trials(run, fixed, 'none', [broke, 'leaked'])
    await trials(run, fixed, 'full', [yes])
    assert.isTrue((await conventionReport(run)).fullyJudged)

    // Still running: never fully judged.
    const running = await makeRun(config, EvalRunStatus.Running)
    await trials(running, fixed, 'full', [yes])
    assert.isFalse((await conventionReport(running)).fullyJudged)

    // Nothing to judge: not fully judged either.
    const empty = await makeRun(config)
    await trials(empty, fixed, 'full', ['leaked'])
    assert.isFalse((await conventionReport(empty)).fullyJudged)
  })

  test('a run from before the verdicts waits for them, its script grades counting nothing', async ({
    assert,
  }) => {
    const { config } = await setup()
    const run = await makeRun(config)
    for (const condition of ['none', 'full'] as const) {
      for (const attempt of [1, 2, 3]) {
        await ConventionEvalTrial.create({
          runId: run.id,
          taskId: FIXED,
          generatedTaskId: null,
          ruleSlot: fixed.slot,
          ruleId: fixed.rule,
          condition,
          attempt,
          successVerdict: 'pass',
          successReason: 'done',
          complianceVerdict: 'fail',
          complianceReason: 'checked',
          errorReason: null,
          inputTokens: 0,
          cachedInputTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          costUsd: null,
          durationMs: 1,
          output: 'the agent said things',
        })
      }
    }

    const report = await conventionReport(run)

    assert.equal(report.totals.waiting, 6)
    assert.isFalse(report.fullyJudged)
    const none = { ruleJudged: 0, ruleFollowed: 0, taskJudged: 0, taskDone: 0 }
    assert.deepEqual(report.totals.none, none)
    assert.deepEqual(report.totals.full, none)
    assert.isNull(report.previous)
  })

  test('previous is the newest fully judged done run of the very same tasks', async ({
    assert,
  }) => {
    const { config, rule } = await setup()
    const row = await keep(config, generated(rule.id))
    const own = { slug: row.slug, row, slot: 'own', rule: String(rule.id) }
    const sameTasks = async (status: EvalRunStatus, full: Judged[]) => {
      const run = await makeRun(config, status)
      await run.related('tasks').attach([row.id])
      await trials(run, fixed, 'none', [broke])
      await trials(run, fixed, 'full', full)
      await trials(run, own, 'none', [broke])
      await trials(run, own, 'full', full)
      return run
    }

    const older = await sameTasks(EvalRunStatus.Done, [broke])
    // Same tasks, but it did not finish: never a reference.
    await sameTasks(EvalRunStatus.Cancelled, [broke])
    // Finished, but without the generated task.
    const fixedOnly = await makeRun(config)
    await trials(fixedOnly, fixed, 'full', [yes])
    // Finished, the same task id but another version of it: another fingerprint.
    const other = await keep(config, {
      ...generated(rule.id),
      followed: 'The new function is named with a verb, in English.',
    })
    assert.equal(other.slug, row.slug)
    const changed = await makeRun(config)
    await trials(changed, fixed, 'full', [yes])
    await trials(changed, { ...own, slug: other.slug, row: other }, 'full', [yes])
    const current = await sameTasks(EvalRunStatus.Done, [yes])

    const report = await conventionReport(current)

    assert.equal(report.previous?.runId, older.id)
    // The share of `full` trials judged to follow the rule, from 0/2 to 2/2.
    assert.deepEqual(report.previous?.delta, { ruleFollowed: 1, taskDone: 0 })
    assert.isNull((await conventionReport(older)).previous)
  })

  test('previous is null while the older run still waits, or this one does', async ({ assert }) => {
    const { config } = await setup()
    const older = await makeRun(config)
    await trials(older, fixed, 'full', [yes, null])
    const current = await makeRun(config)
    await trials(current, fixed, 'full', [yes, yes])
    assert.isNull((await conventionReport(current)).previous)

    const judged = await ConventionEvalTrial.query()
      .where('runId', older.id)
      .whereNull('ownerVerdict')
      .firstOrFail()
    judged.ownerVerdict = broke
    await judged.save()
    assert.equal((await conventionReport(current)).previous?.runId, older.id)

    const waiting = await makeRun(config)
    await trials(waiting, fixed, 'full', [yes, null])
    assert.isNull((await conventionReport(waiting)).previous)
  })

  test('previous is a run of the same provider and model only', async ({ assert }) => {
    const { config } = await setup()
    const withProvider = async (providerKind: ConventionEvalRun['providerKind'], model: string) => {
      const run = await makeRun(config, EvalRunStatus.Done, { providerKind, model })
      await trials(run, fixed, 'full', [yes])
      return run
    }
    const sameProvider = await withProvider('mistral', 'mistral-small-2603')
    await withProvider('mistral', 'mistral-large-2603')
    await withProvider('anthropic', 'mistral-small-2603')
    const current = await withProvider('mistral', 'mistral-small-2603')

    assert.equal((await conventionReport(current)).previous?.runId, sameProvider.id)
  })
})
