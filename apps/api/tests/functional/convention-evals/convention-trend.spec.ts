/**
 * The trend of a configuration's convention tests: one point per `done` harness run, counted over
 * the tasks whose every trial that can take a verdict has one.
 */
import { test } from '@japa/runner'
import { EvalRunStatus } from '#app/convention-evals/constants/convention-evals'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import ConventionEvalTrial from '#app/convention-evals/models/convention-eval-trial'
import type { OwnerVerdict } from '#app/convention-evals/services/trial-verdict'
import type User from '#app/users/models/user'
import { json, makeConfig, makeUser, turnOn } from '#tests/helpers/convention-evals'
import { FakeEvalSandboxes } from '#tests/helpers/fake-eval-sandbox'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

const yes: OwnerVerdict = { taskDone: 'yes', ruleFollowed: 'yes' }
const broke: OwnerVerdict = { taskDone: 'yes', ruleFollowed: 'no' }

async function makeRun(
  user: User,
  configId: number,
  status: EvalRunStatus = EvalRunStatus.Done,
  path: 'harness' | 'cli' = 'harness',
) {
  return ConventionEvalRun.create({
    userId: user.id,
    agentConfigId: configId,
    path,
    agent: path === 'cli' ? 'claude-code' : 'harness',
    providerKind: 'mistral',
    model: 'mistral-small-2603',
    status,
    failureReason: null,
    capUsd: 5,
    estimateLowUsd: null,
    estimateHighUsd: null,
    pricesCheckedOn: '2026-11-27',
    costUsd: 0.25,
    inputTokens: 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    trialCount: 4,
    configRevision: 1,
    catalogVersion: '0.19.0',
    startedAt: null,
    endedAt: null,
  })
}

async function trial(
  run: ConventionEvalRun,
  taskId: string,
  condition: 'none' | 'full',
  verdict: OwnerVerdict | null | 'leaked',
) {
  const leaked = verdict === 'leaked'
  await ConventionEvalTrial.create({
    runId: run.id,
    taskId,
    generatedTaskId: null,
    ruleSlot: 'git.commit-messages',
    ruleId: 'conventional',
    condition,
    attempt: 1,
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
    ownerVerdict: leaked ? null : verdict,
  })
}

test.group('Convention tests - the trend', (group) => {
  let sandboxes: FakeEvalSandboxes
  group.each.setup(async () => {
    const rollback = await withDefaultFlags()
    sandboxes = new FakeEvalSandboxes().install()
    return async () => {
      sandboxes.restore()
      await rollback()
    }
  })

  test('counts judged tasks only, done runs only, and fingerprints the task set', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await turnOn(user)
    const configId = await makeConfig(client, user, 'commits')

    const first = await makeRun(user, configId)
    await trial(first, 'fix-sum', 'none', broke)
    await trial(first, 'fix-sum', 'full', yes)
    // Only `none` judged: in neither line.
    await trial(first, 'add-tax', 'none', yes)
    await trial(first, 'add-tax', 'full', null)
    // Its `none` trial leaked: judged in `full` only, so in neither line.
    await trial(first, 'leaky', 'none', 'leaked')
    await trial(first, 'leaky', 'full', yes)

    const cancelled = await makeRun(user, configId, EvalRunStatus.Cancelled)
    await trial(cancelled, 'fix-sum', 'none', broke)
    await trial(cancelled, 'fix-sum', 'full', yes)

    // A coding agent's CLI (path I): no point.
    const cli = await makeRun(user, configId, EvalRunStatus.Done, 'cli')
    await trial(cli, 'fix-sum', 'none', broke)
    await trial(cli, 'fix-sum', 'full', yes)

    const second = await makeRun(user, configId)
    await trial(second, 'fix-sum', 'none', broke)
    await trial(second, 'fix-sum', 'full', yes)

    const response = await client
      .get(`/agent-configs/${configId}/evals/trend`)
      .headers(json)
      .loginAs(user)
    response.assertStatus(200)
    const { points } = response.body() as {
      points: {
        runId: number
        taskSet: string
        waiting: number
        costUsd: number
        byRule: { slot: string; rule: string; none: unknown; full: unknown }[]
      }[]
    }

    assert.deepEqual(
      points.map((point) => point.runId),
      [first.id, second.id],
    )
    const [a, b] = points
    assert.equal(a?.waiting, 1)
    assert.equal(a?.costUsd, 0.25)
    assert.deepEqual(a?.byRule, [
      {
        slot: 'git.commit-messages',
        rule: 'conventional',
        none: { ruleJudged: 1, ruleFollowed: 0, taskJudged: 1, taskDone: 1 },
        full: { ruleJudged: 1, ruleFollowed: 1, taskJudged: 1, taskDone: 1 },
      },
    ])
    assert.deepEqual(a?.byRule, b?.byRule)
    // Both count `fix-sum` alone, whatever else the first run held.
    assert.equal(a?.taskSet, b?.taskSet)
    assert.match(a?.taskSet ?? '', /^[0-9a-f]{64}$/)

    const intruder = await makeUser()
    await turnOn(intruder)
    ;(
      await client.get(`/agent-configs/${configId}/evals/trend`).headers(json).loginAs(intruder)
    ).assertStatus(404)
  })

  test('a point that counts fewer of the same tasks has another task set', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    await turnOn(user)
    const configId = await makeConfig(client, user, 'commits')

    const whole = await makeRun(user, configId)
    const partly = await makeRun(user, configId)
    for (const run of [whole, partly]) {
      await trial(run, 'fix-sum', 'none', broke)
      await trial(run, 'fix-sum', 'full', yes)
      await trial(run, 'add-tax', 'none', yes)
      await trial(run, 'add-tax', 'full', run === whole ? yes : null)
    }

    const response = await client
      .get(`/agent-configs/${configId}/evals/trend`)
      .headers(json)
      .loginAs(user)
    response.assertStatus(200)
    const { points } = response.body() as { points: { taskSet: string; waiting: number }[] }
    const [a, b] = points
    assert.deepEqual(
      points.map((point) => point.waiting),
      [0, 1],
    )
    assert.notEqual(a?.taskSet, b?.taskSet)
  })
})
