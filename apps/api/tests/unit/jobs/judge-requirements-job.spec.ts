import type { Logger } from '@adonisjs/core/logger'
import app from '@adonisjs/core/services/app'
import { test } from '@japa/runner'
import { AI_QUEUE, AiRunKind, AiRunStatus } from '#app/ai-runs/constants/ai-runs'
import AiRun from '#app/ai-runs/models/ai-run'
import RepositorySandbox from '#app/assistant/services/repository-sandbox'
import JudgeRequirementsJob from '#app/jobs/judge-requirements_job'
import LanguageModels from '#app/llm/services/language-models'
import Project from '#app/projects/models/project'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import User from '#app/users/models/user'

/*
 * `JudgeRequirementsJob` before it opens anything: what it does with a run it must not start, or
 * cannot. The sandboxes and the models are swapped for fakes that throw on any use; the verdicts
 * themselves are in `tests/functional/requirement-verdicts/requirement-verdicts.spec.ts`.
 */

class ThrowingLanguageModels extends LanguageModels {
  override create(): never {
    throw new Error('The job called a model')
  }
}

class ThrowingSandboxes extends RepositorySandbox {
  override async create(): Promise<never> {
    throw new Error('The job opened a sandbox')
  }
  override async resume(): Promise<never> {
    throw new Error('The job resumed a sandbox')
  }
}

async function queuedRun(
  params: Record<string, unknown>,
  status: AiRunStatus = AiRunStatus.Queued,
) {
  const user = await User.create({
    email: `verdicts-job-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  return AiRun.create({
    userId: user.id,
    projectId: project.id,
    kind: AiRunKind.RequirementVerdicts,
    status,
    providerKind: 'mistral',
    providerModel: 'mistral-small-latest',
    capUsd: null,
    params,
    progressDone: 0,
    progressTotal: 0,
    outcome: null,
  })
}

async function runJob(runId: number) {
  const job = new JudgeRequirementsJob()
  job.data = { runId }
  job.logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger
  await job.process()
}

test.group('JudgeRequirementsJob', (group) => {
  group.each.setup(() => {
    app.container.swap(LanguageModels, () => new ThrowingLanguageModels())
    app.container.swap(RepositorySandbox, () => new ThrowingSandboxes())
    return () => {
      app.container.restore(LanguageModels)
      app.container.restore(RepositorySandbox)
    }
  })

  test('runs on the ai queue and is never retried', ({ assert }) => {
    assert.equal(JudgeRequirementsJob.defaultQueue, AI_QUEUE)
    assert.equal(JudgeRequirementsJob.options.attempts, 1)
  })

  test('a run that is gone, already started or ended is left alone', async ({ assert }) => {
    await runJob(2_000_000_000)
    for (const status of [AiRunStatus.Running, AiRunStatus.Done, AiRunStatus.Cancelled]) {
      const run = await queuedRun({ requirementIds: [1], locale: 'en' }, status)
      await runJob(run.id)
      await run.refresh()
      assert.equal(run.status, status)
      assert.isNull(run.endedAt)
      assert.isNull(await RequirementReview.query().where('aiRunId', run.id).first())
    }
  })

  test('a project left without a ready map ends the run failed, no_map', async ({ assert }) => {
    const run = await queuedRun({ requirementIds: [1, 2], locale: 'fr' })
    await runJob(run.id)
    await run.refresh()
    assert.equal(run.status, AiRunStatus.Failed)
    assert.equal(run.outcome, 'no_map')
    assert.equal(run.progressTotal, 2)
    assert.equal(run.progressDone, 0)
    assert.isNotNull(run.startedAt)
    assert.isNotNull(run.endedAt)
  })

  test('params that do not read end the run failed, error', async ({ assert }) => {
    for (const params of [
      {},
      { requirementIds: 1 },
      { requirementIds: ['1', 2] },
      { requirementIds: [1.5] },
    ]) {
      const run = await queuedRun(params)
      await runJob(run.id)
      await run.refresh()
      assert.equal(run.status, AiRunStatus.Failed)
      assert.equal(run.outcome, 'error')
    }
  })
})
