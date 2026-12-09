/**
 * The owner's verdict on a trial: set, changed or removed on a trial of an ended run that stored
 * an output, by the configuration's owner only.
 */
import { test } from '@japa/runner'
import { EvalRunStatus } from '#app/convention-evals/constants/convention-evals'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import ConventionEvalTrial from '#app/convention-evals/models/convention-eval-trial'
import type User from '#app/users/models/user'
import { json, makeConfig, makeUser, turnOn } from '#tests/helpers/convention-evals'
import { FakeEvalSandboxes } from '#tests/helpers/fake-eval-sandbox'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

async function makeRun(user: User, configId: number, status: EvalRunStatus = EvalRunStatus.Done) {
  return ConventionEvalRun.create({
    userId: user.id,
    agentConfigId: configId,
    path: 'harness',
    agent: 'harness',
    providerKind: 'mistral',
    model: 'mistral-small-2603',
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
    trialCount: 2,
    configRevision: 1,
    catalogVersion: '0.19.0',
    startedAt: null,
    endedAt: null,
  })
}

function makeTrial(run: ConventionEvalRun, output: string | null = 'the agent said things') {
  return ConventionEvalTrial.create({
    runId: run.id,
    taskId: 'fix-sum',
    generatedTaskId: null,
    ruleSlot: 'git.commit-messages',
    ruleId: 'conventional',
    condition: 'full',
    attempt: 1,
    successVerdict: null,
    successReason: null,
    complianceVerdict: null,
    complianceReason: null,
    errorReason: output === null ? 'leaked' : null,
    inputTokens: 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    costUsd: null,
    durationMs: 1,
    output,
  })
}

test.group('Convention tests - the owner verdict', (group) => {
  let sandboxes: FakeEvalSandboxes
  group.each.setup(async () => {
    const rollback = await withDefaultFlags()
    sandboxes = new FakeEvalSandboxes().install()
    return async () => {
      sandboxes.restore()
      await rollback()
    }
  })

  test('set, change and remove a verdict', async ({ client, assert }) => {
    const user = await makeUser()
    await turnOn(user)
    const configId = await makeConfig(client, user, 'commits')
    const run = await makeRun(user, configId)
    const trial = await makeTrial(run)
    const url = `/agent-configs/${configId}/evals/${run.id}/trials/${trial.id}`

    const set = await client
      .patch(url)
      .headers(json)
      .loginAs(user)
      .json({ verdict: { taskDone: 'yes', ruleFollowed: 'not_applicable' } })
    set.assertStatus(200)
    assert.deepEqual(set.body().ownerVerdict, { taskDone: 'yes', ruleFollowed: 'not_applicable' })
    await trial.refresh()
    assert.isNotNull(trial.ownerVerdictAt)

    const changed = await client
      .patch(url)
      .headers(json)
      .loginAs(user)
      .json({ verdict: { unusable: true } })
    changed.assertStatus(200)
    await trial.refresh()
    assert.deepEqual(trial.ownerVerdict, { unusable: true })

    const removed = await client.patch(url).headers(json).loginAs(user).json({ verdict: null })
    removed.assertStatus(200)
    assert.isNull(removed.body().ownerVerdict)
    await trial.refresh()
    assert.isNull(trial.ownerVerdict)
    assert.isNull(trial.ownerVerdictAt)

    const shown = await client
      .get(`/agent-configs/${configId}/evals/${run.id}`)
      .headers(json)
      .loginAs(user)
    shown.assertStatus(200)
    assert.isNull(shown.body().trials[0].ownerVerdict)
  })

  test('the run list and the run page count the trials that wait', async ({ client, assert }) => {
    const user = await makeUser()
    await turnOn(user)
    const configId = await makeConfig(client, user, 'commits')
    const run = await makeRun(user, configId)
    const judged = await makeTrial(run)
    judged.ownerVerdict = { unusable: true }
    await judged.save()
    await makeTrial(run)
    await makeTrial(run, null)

    const list = await client.get(`/agent-configs/${configId}/evals`).headers(json).loginAs(user)
    list.assertStatus(200)
    assert.equal(list.body().data[0].waiting, 1)
    const shown = await client
      .get(`/agent-configs/${configId}/evals/${run.id}`)
      .headers(json)
      .loginAs(user)
    assert.equal(shown.body().run.waiting, 1)
  })

  test('another account, a running run, a leaked trial and an invalid pair are refused', async ({
    client,
  }) => {
    const user = await makeUser()
    await turnOn(user)
    const configId = await makeConfig(client, user, 'commits')
    const run = await makeRun(user, configId)
    const trial = await makeTrial(run)
    const url = `/agent-configs/${configId}/evals/${run.id}/trials/${trial.id}`
    const verdict = { taskDone: 'yes', ruleFollowed: 'yes' }

    const intruder = await makeUser()
    await turnOn(intruder)
    ;(await client.patch(url).headers(json).loginAs(intruder).json({ verdict })).assertStatus(404)

    // A trial of another run of the same configuration.
    const otherRun = await makeRun(user, configId)
    ;(
      await client
        .patch(`/agent-configs/${configId}/evals/${otherRun.id}/trials/${trial.id}`)
        .headers(json)
        .loginAs(user)
        .json({ verdict })
    ).assertStatus(404)

    const running = await makeRun(user, configId, EvalRunStatus.Running)
    const runningTrial = await makeTrial(running)
    ;(
      await client
        .patch(`/agent-configs/${configId}/evals/${running.id}/trials/${runningTrial.id}`)
        .headers(json)
        .loginAs(user)
        .json({ verdict })
    ).assertStatus(409)

    const leaked = await makeTrial(run, null)
    ;(
      await client
        .patch(`/agent-configs/${configId}/evals/${run.id}/trials/${leaked.id}`)
        .headers(json)
        .loginAs(user)
        .json({ verdict })
    ).assertStatus(422)

    for (const invalid of [
      { taskDone: 'yes' },
      { taskDone: 'maybe', ruleFollowed: 'yes' },
      { taskDone: 'yes', ruleFollowed: 'unclear' },
      { unusable: false },
    ]) {
      ;(
        await client.patch(url).headers(json).loginAs(user).json({ verdict: invalid })
      ).assertStatus(422)
    }
  })
})
