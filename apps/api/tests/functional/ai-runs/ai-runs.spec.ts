import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import { AI_RUN_LIMITS, AiRunKind, AiRunOutcome, AiRunStatus } from '#app/ai-runs/constants/ai-runs'
import AiRun from '#app/ai-runs/models/ai-run'
import { advance, finishRun, markRunning, startRun } from '#app/ai-runs/services/ai-runs'
import type { AiRunsOutput } from '#app/ai-runs/validators/ai-runs-output'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import Project from '#app/projects/models/project'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

/* The runs of the owner's model as jobs: the row, its routes and the service the jobs use. */

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const PROVIDER = { kind: 'mistral', model: 'mistral-small-latest' } as const
const FLAGS = [
  FeatureFlagKey.CodeMaps,
  FeatureFlagKey.DesignRecords,
  FeatureFlagKey.RequirementVerdicts,
  FeatureFlagKey.CodeGraph,
] as const

const unique = () => Math.random().toString(36).slice(2)

async function owner() {
  const user = await User.create({
    email: `ai-runs-${unique()}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  for (const flag of FLAGS) await updateFlag(flag, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  return { user, project }
}

function insertRun(project: Project, status: AiRunStatus, kind: AiRunKind = AiRunKind.CodeRules) {
  return AiRun.create({
    userId: project.userId,
    projectId: project.id,
    kind,
    status,
    providerKind: PROVIDER.kind,
    providerModel: PROVIDER.model,
    capUsd: 5,
    params: { moduleKeys: ['domain:apps/api/app/projects'] },
    progressDone: 0,
    progressTotal: 1,
    outcome: null,
  })
}

test.group('AI runs', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('lists the runs of a project, newest first, owner only', async ({ client, assert }) => {
    const { user, project } = await owner()
    const older = await insertRun(project, AiRunStatus.Done)
    older.createdAt = DateTime.now().minus({ minutes: 5 })
    older.outcome = AiRunOutcome.ProposalsFull
    await older.save()
    const newer = await insertRun(project, AiRunStatus.Running)
    await insertRun(project, AiRunStatus.Done, AiRunKind.RequirementVerdicts)

    const response = await client
      .get(`/projects/${project.id}/ai-runs`)
      .qs({ kind: AiRunKind.CodeRules })
      .headers(json)
      .loginAs(user)
    response.assertStatus(200)
    const { data } = response.body() as AiRunsOutput
    assert.deepEqual(
      data.map((run) => run.id),
      [newer.id, older.id],
    )
    assert.equal(data[0]?.status, AiRunStatus.Running)
    assert.deepEqual(data[0]?.progress, { done: 0, total: 1 })
    assert.equal(data[1]?.outcome, AiRunOutcome.ProposalsFull)
    assert.deepEqual(data[0]?.provider, PROVIDER)

    const stranger = await owner()
    const refused = await client
      .get(`/projects/${project.id}/ai-runs`)
      .qs({ kind: AiRunKind.CodeRules })
      .headers(json)
      .loginAs(stranger.user)
    refused.assertStatus(404)
  })

  test('a run with a session shows its cap and spend; one without shows null', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    const bare = await insertRun(project, AiRunStatus.Done)
    bare.createdAt = DateTime.now().minus({ minutes: 5 })
    await bare.save()
    const spent = await insertRun(project, AiRunStatus.Done)
    const session = (values: { spentUsd: number; inputTokens: number }) =>
      RequirementReview.create({
        projectId: project.id,
        userId: user.id,
        aiRunId: spent.id,
        codeMapId: null,
        repositoryUrl: 'https://github.com/acme/shop',
        commit: 'a'.repeat(40),
        providerKind: PROVIDER.kind,
        providerModel: PROVIDER.model,
        capUsd: 3,
        capTokens: null,
        cachedInputTokens: 5,
        cacheWriteTokens: 7,
        outputTokens: 100,
        calls: 1,
        sandboxId: null,
        sandboxUsedAt: null,
        endedAt: DateTime.now(),
        ...values,
      })
    await session({ spentUsd: 0.5, inputTokens: 10 })
    // The newest session of the run is the one answered.
    await session({ spentUsd: 0.123456, inputTokens: 1000 })

    const response = await client
      .get(`/projects/${project.id}/ai-runs`)
      .qs({ kind: AiRunKind.CodeRules })
      .headers(json)
      .loginAs(user)
    response.assertStatus(200)
    const [withSession, without] = (response.body() as AiRunsOutput).data
    assert.equal(withSession?.id, spent.id)
    assert.equal(withSession?.capUsd, 3)
    assert.isNull(withSession?.capTokens)
    assert.equal(withSession?.spentUsd, 0.123456)
    assert.deepEqual(withSession?.tokens, {
      input: 1000,
      cachedInput: 5,
      cacheWrite: 7,
      output: 100,
    })
    assert.equal(without?.id, bare.id)
    assert.equal(without?.capUsd, bare.capUsd)
    assert.isNull(without?.capTokens)
    assert.isNull(without?.spentUsd)
    assert.isNull(without?.tokens)
  })

  test('404 while the kind is off for the caller', async ({ client }) => {
    const { user, project } = await owner()
    await updateFlag(FeatureFlagKey.CodeGraph, { enabled: false, rollout: 100, rules: [] }, user)
    const run = await insertRun(project, AiRunStatus.Running)
    const list = await client
      .get(`/projects/${project.id}/ai-runs`)
      .qs({ kind: AiRunKind.CodeRules })
      .headers(json)
      .loginAs(user)
    list.assertStatus(404)
    const cancel = await client.post(`/ai-runs/${run.id}/cancel`).headers(json).loginAs(user)
    cancel.assertStatus(404)
  })

  test('cancel marks the request; an ended run answers 409', async ({ client, assert }) => {
    const { user, project } = await owner()
    const running = await insertRun(project, AiRunStatus.Running)
    const cancelled = await client.post(`/ai-runs/${running.id}/cancel`).headers(json).loginAs(user)
    cancelled.assertStatus(204)
    await running.refresh()
    assert.isNotNull(running.cancelRequestedAt)
    assert.equal(running.status, AiRunStatus.Running, 'its job stops it between two calls')

    const stranger = await owner()
    const hidden = await client
      .post(`/ai-runs/${running.id}/cancel`)
      .headers(json)
      .loginAs(stranger.user)
    hidden.assertStatus(404)

    await finishRun(running.id, AiRunStatus.Cancelled)
    const ended = await insertRun(project, AiRunStatus.Done)
    const refused = await client.post(`/ai-runs/${ended.id}/cancel`).headers(json).loginAs(user)
    refused.assertStatus(409)
  })

  test('cancel ends a queued run at once: no job holds it', async ({ client, assert }) => {
    const { user, project } = await owner()
    const waiting = await insertRun(project, AiRunStatus.Queued)
    const cancelled = await client.post(`/ai-runs/${waiting.id}/cancel`).headers(json).loginAs(user)
    cancelled.assertStatus(204)
    await waiting.refresh()
    assert.equal(waiting.status, AiRunStatus.Cancelled)
    assert.isNotNull(waiting.endedAt)
    assert.isNotNull(waiting.cancelRequestedAt)
    // The project is free for another run.
    const next = await startRun(
      project,
      { kind: AiRunKind.CodeRules, params: {}, provider: PROVIDER },
      async () => {},
    )
    assert.instanceOf(next, AiRun)
  })

  test('a job that cannot be queued in time ends the run failed and frees the project', async ({
    assert,
  }) => {
    const { project } = await owner()
    const input = { kind: AiRunKind.CodeRules, params: {}, provider: PROVIDER }
    const hung = await startRun(project, input, () => new Promise(() => {}))
    assert.equal(hung, 'unavailable')
    const run = await AiRun.query().where('projectId', project.id).firstOrFail()
    assert.equal(run.status, AiRunStatus.Failed)
    assert.equal(run.outcome, AiRunOutcome.Error)
    assert.instanceOf(await startRun(project, input, async () => {}), AiRun)
  }).timeout(AI_RUN_LIMITS.queueTimeoutMs + 5000)

  test('startRun refuses a second active run in a project', async ({ assert }) => {
    const { project } = await owner()
    const dispatched: number[] = []
    const job = async (runId: number) => {
      dispatched.push(runId)
    }
    const input = { kind: AiRunKind.CodeRules, params: {}, provider: PROVIDER }
    const first = await startRun(project, input, job)
    assert.instanceOf(first, AiRun)
    const second = await startRun(project, { ...input, kind: AiRunKind.RequirementVerdicts }, job)
    assert.equal(second, 'run_in_progress')
    assert.deepEqual(dispatched, [(first as AiRun).id])
    assert.equal((first as AiRun).status, AiRunStatus.Queued)
  })

  test('progress and ends never overwrite an ended run', async ({ assert }) => {
    const { project } = await owner()
    const run = await insertRun(project, AiRunStatus.Queued)
    await markRunning(run.id, 3)
    await advance(run.id, 2)
    await run.refresh()
    assert.equal(run.status, AiRunStatus.Running)
    assert.isNotNull(run.startedAt)
    assert.equal(run.progressDone, 2)
    assert.equal(run.progressTotal, 3)

    await finishRun(run.id, AiRunStatus.Failed, AiRunOutcome.TimeLimit)
    await finishRun(run.id, AiRunStatus.Done)
    await advance(run.id, 3)
    await run.refresh()
    assert.equal(run.status, AiRunStatus.Failed)
    assert.equal(run.outcome, AiRunOutcome.TimeLimit)
    assert.equal(run.progressDone, 2)
    assert.isNotNull(run.endedAt)
  })
})
