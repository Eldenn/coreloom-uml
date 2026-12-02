/**
 * The report of a convention test: per task its rule, instruction and proof, its rates per
 * condition and what the conventions changed, the tasks left out, and the change from the newest
 * finished run of the same tasks. Reads the stored rows only.
 */
import db from '@adonisjs/lucid/services/db'
import { EVAL_TASKS, type GeneratedTask, Polarity, Verdict } from '@coreloom-uml/catalog/evals'
import { test } from '@japa/runner'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigRule from '#app/agent-configs/models/agent-config-rule'
import { EvalRunStatus } from '#app/convention-evals/constants/convention-evals'
import type { TaskProof } from '#app/convention-evals/constants/task-proof'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import type ConventionEvalTask from '#app/convention-evals/models/convention-eval-task'
import ConventionEvalTrial from '#app/convention-evals/models/convention-eval-trial'
import {
  CONVENTION_REPORT_LIMITS,
  conventionReport,
} from '#app/convention-evals/services/convention-report'
import { storeTasks } from '#app/convention-evals/services/task-store'
import User from '#app/users/models/user'

const FIXED = 'commit-messages-conventional'
const PASS = { verdict: Verdict.Pass, reason: 'ok' }
const PROOF: TaskProof = {
  holds: true,
  untouched: Verdict.Fail,
  reference: { success: PASS, compliance: PASS },
  violation: { success: PASS, compliance: { verdict: Verdict.Fail, reason: 'broke it' } },
  problem: null,
}

const generated = (ruleId: number, id = 'verb-names'): GeneratedTask => ({
  id,
  rule: { kind: 'own', ruleId },
  polarity: Polarity.Applies,
  instruction: 'Add a function that doubles a number to src/math.js.',
  files: { 'src/math.js': 'export const half = (n) => n / 2\n' },
  success: 'grep -q double src/math.js',
  compliance: `grep -q verb src/math.js # ${id}`,
  reference: 'echo reference',
  violation: 'echo violation',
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
  const [row] = await db.transaction((trx) => storeTasks(config, [{ task, proof: PROOF }], trx))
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

type Grades = { success: string | null; compliance: string | null; reason?: string }

/** One trial per grade given, attempts counted per condition. */
async function trials(
  run: ConventionEvalRun,
  task: { slug: string; row: ConventionEvalTask | null; slot: string; rule: string },
  condition: 'none' | 'full',
  grades: Grades[],
) {
  for (const [index, grade] of grades.entries()) {
    await ConventionEvalTrial.create({
      runId: run.id,
      taskId: task.slug,
      generatedTaskId: task.row?.id ?? null,
      ruleSlot: task.slot,
      ruleId: task.rule,
      condition,
      attempt: index + 1,
      successVerdict: grade.success,
      successReason: grade.success === null ? null : 'done',
      complianceVerdict: grade.compliance,
      complianceReason: grade.compliance === null ? null : (grade.reason ?? 'checked'),
      errorReason: grade.success === null ? 'runner_failed' : null,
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

const fixed = { slug: FIXED, row: null, slot: 'git.commit-messages', rule: 'conventional' }
const pass = (reason?: string): Grades => ({ success: 'pass', compliance: 'pass', reason })
const fail = (reason?: string): Grades => ({ success: 'pass', compliance: 'fail', reason })

test.group('Convention tests - the report', () => {
  test('rates, what the conventions change, the proof and the tasks left out', async ({
    assert,
  }) => {
    const { config, rule } = await setup()
    const row = await keep(config, generated(rule.id))
    const run = await makeRun(config)
    await run.related('tasks').attach([row.id])
    run.skippedTasks = [{ taskId: 999, slug: 'gone-task', reason: 'rule_gone' }]
    await run.save()
    const own = { slug: row.slug, row, slot: 'own', rule: String(rule.id) }
    await trials(run, fixed, 'none', [fail('not conventional'), fail('not conventional'), pass()])
    await trials(run, fixed, 'full', [pass(), pass(), pass()])
    await trials(run, own, 'none', [
      fail(),
      { success: 'pass', compliance: 'not-applicable', reason: 'no function added' },
      { success: null, compliance: null },
    ])
    await trials(run, own, 'full', [pass(), pass(), fail()])

    const report = await conventionReport(run)

    assert.lengthOf(report.tasks, 2)
    const [first, second] = report.tasks
    assert.equal(first?.id, FIXED)
    assert.equal(first?.source, 'fixed')
    assert.isNull(first?.rowId)
    assert.deepEqual(first?.rule, { slot: 'git.commit-messages', rule: 'conventional', text: null })
    assert.equal(first?.instruction, EVAL_TASKS.find((task) => task.id === FIXED)?.instruction)
    assert.isNull(first?.proof)
    assert.deepEqual(first?.byCondition.none.compliance, { passed: 1, graded: 3 })
    assert.deepEqual(first?.byCondition.full.compliance, { passed: 3, graded: 3 })
    assert.deepEqual(first?.byCondition.none.success, { passed: 3, graded: 3 })
    // Each reason once, a passing grade's left out.
    assert.deepEqual(first?.byCondition.none.reasons, ['not conventional'])
    assert.deepEqual(first?.byCondition.full.reasons, [])
    assert.closeTo(first?.delta.compliance ?? 0, 2 / 3, 1e-9)
    assert.equal(first?.delta.success, 0)

    assert.equal(second?.id, 'verb-names')
    assert.equal(second?.source, 'generated')
    assert.equal(second?.rowId, row.id)
    assert.deepEqual(second?.rule, { slot: 'own', rule: String(rule.id), text: rule.text })
    assert.equal(second?.instruction, 'Add a function that doubles a number to src/math.js.')
    assert.deepEqual(second?.proof, PROOF)
    // A not-applicable grade and a trial with no grade are not graded.
    assert.deepEqual(second?.byCondition.none.compliance, { passed: 0, graded: 1 })
    assert.deepEqual(second?.byCondition.none.success, { passed: 2, graded: 2 })
    assert.deepEqual(second?.byCondition.none.reasons, ['checked', 'no function added'])
    assert.deepEqual(second?.byCondition.full.compliance, { passed: 2, graded: 3 })
    assert.closeTo(second?.delta.compliance ?? 0, 2 / 3, 1e-9)

    assert.deepEqual(report.skipped, [{ id: 'gone-task', state: 'rule_gone' }])
    assert.deepEqual(report.totals, {
      trials: 12,
      errors: 1,
      none: { success: { passed: 5, graded: 5 }, compliance: { passed: 1, graded: 4 } },
      full: { success: { passed: 6, graded: 6 }, compliance: { passed: 5, graded: 6 } },
    })
    assert.isNull(report.previous)
  })

  test('a condition with no graded trial has no delta, and reasons are bounded', async ({
    assert,
  }) => {
    const { config } = await setup()
    const run = await makeRun(config)
    const long = 'x'.repeat(CONVENTION_REPORT_LIMITS.reasonLength + 50)
    await trials(
      run,
      fixed,
      'none',
      Array.from({ length: CONVENTION_REPORT_LIMITS.reasons + 2 }, (_, index) =>
        fail(`${String(index)}${long}`),
      ),
    )
    await trials(run, fixed, 'full', [{ success: null, compliance: null }])

    const [task] = (await conventionReport(run)).tasks

    assert.lengthOf(task?.byCondition.none.reasons ?? [], CONVENTION_REPORT_LIMITS.reasons)
    assert.isTrue(
      task?.byCondition.none.reasons.every(
        (reason) => reason.length <= CONVENTION_REPORT_LIMITS.reasonLength,
      ),
    )
    assert.deepEqual(task?.delta, { success: null, compliance: null })
  })

  test('previous is the newest finished run of the very same tasks', async ({ assert }) => {
    const { config, rule } = await setup()
    const row = await keep(config, generated(rule.id))
    const own = { slug: row.slug, row, slot: 'own', rule: String(rule.id) }
    const sameTasks = async (status: EvalRunStatus, full: Grades[]) => {
      const run = await makeRun(config, status)
      await run.related('tasks').attach([row.id])
      await trials(run, fixed, 'none', [fail()])
      await trials(run, fixed, 'full', full)
      await trials(run, own, 'none', [fail()])
      await trials(run, own, 'full', full)
      return run
    }

    const older = await sameTasks(EvalRunStatus.Done, [fail()])
    // Same tasks, but it did not finish: never a reference.
    await sameTasks(EvalRunStatus.Cancelled, [fail()])
    // Finished, but without the generated task.
    const fixedOnly = await makeRun(config)
    await trials(fixedOnly, fixed, 'full', [pass()])
    // Finished, the same task id but another version of it (a changed grader): another fingerprint.
    const other = await keep(config, {
      ...generated(rule.id),
      compliance: 'grep -q other src/math.js',
    })
    assert.equal(other.slug, row.slug)
    const changed = await makeRun(config)
    await trials(changed, fixed, 'full', [pass()])
    await trials(changed, { ...own, slug: other.slug, row: other }, 'full', [pass()])
    const current = await sameTasks(EvalRunStatus.Done, [pass()])

    const report = await conventionReport(current)

    assert.equal(report.previous?.runId, older.id)
    // The share of trials that followed the conventions, from 0/2 to 2/2.
    assert.deepEqual(report.previous?.delta, { success: 0, compliance: 1 })
    // The first run of those tasks has none.
    assert.isNull((await conventionReport(older)).previous)
  })

  test('previous is a run of the same provider and model only', async ({ assert }) => {
    const { config } = await setup()
    const withProvider = async (providerKind: ConventionEvalRun['providerKind'], model: string) => {
      const run = await makeRun(config, EvalRunStatus.Done, { providerKind, model })
      await trials(run, fixed, 'full', [pass()])
      return run
    }
    const sameProvider = await withProvider('mistral', 'mistral-small-2603')
    // The same tasks with another model, then another provider: never a reference.
    await withProvider('mistral', 'mistral-large-2603')
    await withProvider('anthropic', 'mistral-small-2603')
    const current = await withProvider('mistral', 'mistral-small-2603')

    assert.equal((await conventionReport(current)).previous?.runId, sameProvider.id)
  })
})
