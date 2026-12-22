import { randomUUID } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import redis from '@adonisjs/redis/services/main'
import { test } from '@japa/runner'
import queue from '@nemoventures/adonis-jobs/services/main'
import { type Job as BullJob, Worker } from 'bullmq'
import { AI_QUEUE, AiRunKind, AiRunStatus } from '#app/ai-runs/constants/ai-runs'
import AiRun from '#app/ai-runs/models/ai-run'
import { CLONE } from '#app/assistant/services/repository-commands'
import RepositorySandbox from '#app/assistant/services/repository-sandbox'
import { CODE_MAPS_QUEUE, CodeMapStatus } from '#app/code-maps/constants/code-map'
import CodeMap from '#app/code-maps/models/code-map'
import { mapRepository } from '#app/code-maps/services/code-map-extraction'
import { deadlineReason } from '#app/convention-evals/services/run-ledger'
import FollowGithubPushJob from '#app/jobs/follow-github-push_job'
import ImportGithubCodeMapJob from '#app/jobs/import-github-code-map_job'
import JudgeRequirementsJob from '#app/jobs/judge-requirements_job'
import ProposeCodeRulesJob from '#app/jobs/propose-code-rules_job'
import RefreshWatchJob from '#app/jobs/refresh-watch_job'
import ScanSkillVersionJob from '#app/jobs/scan-skill-version_job'
import SendMailJob from '#app/jobs/send-mail_job'
import Project from '#app/projects/models/project'
import {
  JobStopped,
  requestStop,
  stopKey,
  stoppable,
  stoppableFetch,
} from '#app/queue-jobs/services/job-stop'
import { errorTypeOf } from '#app/queue-jobs/services/tasks'
import type { TasksOutput } from '#app/queue-jobs/validators/tasks-output'
import { SKILL_SCANS_QUEUE } from '#app/skills/constants/skill-scan'
import User from '#app/users/models/user'
import { acquireWatchRefresh, releaseWatchRefresh } from '#app/watch/services/watch-refresh-lock'
import env from '#start/env'
import { FakeMapSandboxes, MAPPED_SHA } from '#tests/helpers/fake-map-sandbox'

const json = { accept: 'application/json' }
const ADMIN = 'tasks-admin@example.com'
const PASSWORD = 'a-very-strong-passphrase'
const SCHEDULER = 'admin-tasks-spec'
/** Delayed, so a worker of the development stack sharing this Redis never takes the job. */
const LATER = { delay: 600_000 }

test.group('Admin tasks', (group) => {
  let admin: User

  group.each.setup(() => testUtils.db().withGlobalTransaction())
  group.each.setup(async () => {
    env.set('DEFAULT_ACCOUNT_EMAIL', ADMIN)
    env.set('DEFAULT_ACCOUNT_PASSWORD', 'the-default-passphrase')
    admin = await User.create({ email: ADMIN, password: PASSWORD })
    return () => {
      env.set('DEFAULT_ACCOUNT_EMAIL', '')
      env.set('DEFAULT_ACCOUNT_PASSWORD', '')
    }
  })

  test('is for the admin only', async ({ client }) => {
    const other = await User.create({ email: 'tasks-other@example.com', password: PASSWORD })
    const id = 'default:1'
    ;(await client.get('/admin/tasks').headers(json).loginAs(other)).assertStatus(404)
    for (const [path, body] of [
      ['stops', { id }],
      ['retries', { id }],
      ['removals', { ids: [id] }],
    ] as const) {
      const response = await client
        .post(`/admin/tasks/${path}`)
        .headers(json)
        .json(body)
        .loginAs(other)
      response.assertStatus(404)
    }
  })

  test('finds a job by id or by name, mails included, never its data', async ({
    assert,
    client,
    cleanup,
  }) => {
    const jobId = `tasks-spec-${randomUUID()}`
    const added = await queue
      .useQueue('default')
      .add(SendMailJob.jobName, { to: 'someone@example.com' }, { ...LATER, jobId })
    cleanup(() => added.remove())
    const search = async (qs: object) => {
      const response = await client.get('/admin/tasks').qs(qs).headers(json).loginAs(admin)
      response.assertStatus(200)
      assert.notInclude(JSON.stringify(response.body()), 'someone@example.com')
      return (response.body() as TasksOutput).data.map((task) => task.id)
    }
    const id = `default:${jobId}`
    assert.deepEqual(await search({ search: jobId.toUpperCase() }), [id])
    assert.include(await search({ search: 'sendmail', perPage: 100 }), id)
    // The name on screen, which the web turned into classes.
    assert.include(
      await search({ search: 'envoi', names: [SendMailJob.jobName], perPage: 100 }),
      id,
    )
    assert.deepEqual(await search({ search: jobId, status: 'failed' }), [])
    assert.deepEqual(await search({ search: jobId, queue: 'webhooks' }), [])
  })

  test('lists a scheduled run and refuses to delete it', async ({ assert, client, cleanup }) => {
    const bull = queue.useQueue('default')
    const run = await bull.upsertJobScheduler(
      SCHEDULER,
      { pattern: '0 0 1 1 *' },
      { name: FollowGithubPushJob.jobName, data: {} },
    )
    cleanup(async () => {
      await bull.removeJobScheduler(SCHEDULER)
    })
    const id = `default:${run?.id}`
    const listed = await client
      .get('/admin/tasks')
      .qs({ search: run?.id, status: 'scheduled' })
      .headers(json)
      .loginAs(admin)
    const [task] = (listed.body() as TasksOutput).data
    assert.containsSubset(task, { id, status: 'scheduled', removable: false })
    assert.isNotNull(task.runsAt)

    const removal = await client
      .post('/admin/tasks/removals')
      .headers(json)
      .json({ ids: [id] })
      .loginAs(admin)
    removal.assertStatus(200)
    removal.assertBody({ removed: 0, refused: [id] })
  })

  test('deleting a waiting import fails its map, so nothing waits for it', async ({
    assert,
    client,
  }) => {
    const project = await Project.create({ userId: admin.id, name: 'Tasks' })
    const codeMap = await CodeMap.create({
      projectId: project.id,
      userId: admin.id,
      source: 'github',
      status: CodeMapStatus.Pending,
      repositoryUrl: 'https://github.com/acme/shop',
      extractor: 'graphify',
      extractorVersion: '0.9.108',
      nodeCount: 0,
      edgeCount: 0,
    })
    const added = await queue
      .useQueue(CODE_MAPS_QUEUE)
      .add(ImportGithubCodeMapJob.jobName, { codeMapId: codeMap.id }, LATER)

    const gone = `${CODE_MAPS_QUEUE}:no-such-job`
    const response = await client
      .post('/admin/tasks/removals')
      .headers(json)
      .json({ ids: [`${CODE_MAPS_QUEUE}:${added.id}`, gone] })
      .loginAs(admin)
    response.assertStatus(200)
    response.assertBody({ removed: 1, refused: [gone] })
    assert.isUndefined(await queue.useQueue(CODE_MAPS_QUEUE).getJob(String(added.id)))
    await codeMap.refresh()
    assert.equal(codeMap.status, CodeMapStatus.Failed)
    assert.include(codeMap.failureReason, 'stopped')
  })

  for (const [kind, name] of [
    [AiRunKind.CodeRules, ProposeCodeRulesJob.jobName],
    [AiRunKind.RequirementVerdicts, JudgeRequirementsJob.jobName],
  ] as const) {
    test(`deleting a waiting ${kind} run cancels it, so its project can start another`, async ({
      assert,
      client,
    }) => {
      const project = await Project.create({ userId: admin.id, name: 'Tasks' })
      const run = await AiRun.create({
        projectId: project.id,
        userId: admin.id,
        kind,
        status: AiRunStatus.Queued,
        providerKind: 'anthropic',
        providerModel: 'a-model',
        capUsd: null,
        params: {},
        progressDone: 0,
        progressTotal: 0,
        outcome: null,
      })
      const added = await queue.useQueue(AI_QUEUE).add(name, { runId: run.id }, LATER)
      const response = await client
        .post('/admin/tasks/removals')
        .headers(json)
        .json({ ids: [`${AI_QUEUE}:${added.id}`] })
        .loginAs(admin)
      response.assertBody({ removed: 1, refused: [] })
      await run.refresh()
      assert.equal(run.status, AiRunStatus.Cancelled)
      assert.isNotNull(run.endedAt)
    })
  }

  test('deleting a waiting refresh gives its slot back', async ({ assert, client, cleanup }) => {
    await releaseWatchRefresh()
    assert.isTrue(await acquireWatchRefresh())
    cleanup(() => releaseWatchRefresh())
    const added = await queue.useQueue('default').add(RefreshWatchJob.jobName, {}, LATER)
    const response = await client
      .post('/admin/tasks/removals')
      .headers(json)
      .json({ ids: [`default:${added.id}`] })
      .loginAs(admin)
    response.assertBody({ removed: 1, refused: [] })
    assert.isTrue(await acquireWatchRefresh())
  })

  test('stops a running job, then retries it', async ({ assert, client, cleanup }) => {
    const bull = queue.useQueue(SKILL_SCANS_QUEUE)
    await bull.drain(true)
    const added = await bull.add(
      ScanSkillVersionJob.jobName,
      { skillVersionId: 0, secret: 'in-the-data' },
      { attempts: 2 },
    )
    const id = `${SKILL_SCANS_QUEUE}:${added.id}`
    const post = (path: string, body: object) =>
      client.post(`/admin/tasks/${path}`).headers(json).json(body).loginAs(admin)
    const read = async () => {
      const response = await client
        .get('/admin/tasks')
        .qs({ search: added.id, queue: SKILL_SCANS_QUEUE })
        .headers(json)
        .loginAs(admin)
      return (response.body() as TasksOutput).data.find((task) => task.id === id)
    }

    // Waiting: there is nothing to stop yet, and it has not failed.
    ;(await post('stops', { id })).assertStatus(409)
    ;(await post('retries', { id })).assertStatus(409)

    let ended: (error: Error) => void = () => undefined
    const failure = new Promise<Error>((resolve) => {
      ended = resolve
    })
    let started: () => void = () => undefined
    const running = new Promise<void>((resolve) => {
      started = resolve
    })
    const worker = new Worker(
      SKILL_SCANS_QUEUE,
      (job: BullJob) =>
        stoppable(job, (signal) => {
          started()
          return new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(new Error('cut short')))
          })
        }),
      { connection: { host: env.get('REDIS_HOST'), port: env.get('REDIS_PORT') } },
    )
    worker.on('failed', (_, error) => ended(error))
    cleanup(async () => {
      await worker.close(true)
      await (await bull.getJob(String(added.id)))?.remove()
    })

    await running
    assert.containsSubset(await read(), { status: 'running', stoppable: true, removable: false })
    ;(await post('removals', { ids: [id] })).assertBody({ removed: 0, refused: [id] })
    ;(await post('stops', { id })).assertStatus(204)
    assert.containsSubset(await read(), { status: 'running', stopping: true })

    assert.equal((await failure).message, 'Stopped by the admin')
    await worker.close()
    // An attempt was left: a stopped job never takes it.
    assert.containsSubset(await read(), {
      status: 'stopped',
      attempts: 1,
      errorType: null,
      retryable: true,
      removable: true,
    })
    assert.equal(await redis.exists(stopKey(SKILL_SCANS_QUEUE, String(added.id))), 0)
    ;(await post('retries', { id })).assertStatus(204)
    assert.containsSubset(await read(), { status: 'queued', attempts: 0 })
  }).timeout(15_000)
})

test.group('Stopped work', () => {
  test('an import stopped during its clone reads nothing more and kills its sandbox', async ({
    assert,
    cleanup,
  }) => {
    const sandboxes = new FakeMapSandboxes()
    app.container.swap(RepositorySandbox, () => sandboxes)
    cleanup(() => app.container.restore(RepositorySandbox))
    const controller = new AbortController()
    Object.defineProperty(sandboxes, 'clone', {
      get: () => {
        controller.abort(new JobStopped())
        return { exitCode: 0, output: `${MAPPED_SHA}\n` }
      },
    })
    let revoked = 0
    await assert.rejects(
      () =>
        mapRepository({
          repository: 'https://github.com/acme/shop',
          branch: null,
          ignore: '',
          credential: {
            token: 'ghs_test',
            revoke: async () => {
              revoked += 1
            },
          },
          signal: controller.signal,
        }),
      'Stopped by the admin',
    )
    assert.deepEqual(
      sandboxes.runs.map((run) => run.command),
      [CLONE],
    )
    assert.include(sandboxes.killed, 'sbx-map')
    assert.isAbove(revoked, 0)
  })

  test('a convention test tells a stop from its time limit', ({ assert }) => {
    assert.equal(deadlineReason(AbortSignal.abort(new JobStopped())), 'stopped')
    assert.equal(deadlineReason(AbortSignal.abort()), 'time_limit')
    // As the job joins them: the reason of the one that aborted is kept.
    const joined = AbortSignal.any([
      AbortSignal.timeout(60_000),
      AbortSignal.abort(new JobStopped()),
    ])
    assert.equal(deadlineReason(joined), 'stopped')
  })
})

test.group('stoppable', () => {
  const job = (id: string) => ({ id, queueName: 'default' }) as unknown as BullJob

  test('a stop asked for before the job starts keeps its work from starting', async ({
    assert,
  }) => {
    const id = randomUUID()
    await requestStop('default', id)
    let ran = false
    await assert.rejects(
      () =>
        stoppable(job(id), async () => {
          ran = true
        }),
      'Stopped by the admin',
    )
    assert.isFalse(ran)
  })

  test('a failure right after a stop was asked for is not retried', async ({ assert }) => {
    const id = randomUUID()
    try {
      await stoppable(job(id), async () => {
        await requestStop('default', id)
        throw new Error('the network went away')
      })
      assert.fail('should have thrown')
    } catch (error) {
      assert.instanceOf(error, JobStopped)
    }
  })

  test('a failure without a stop stays what it was', async ({ assert }) => {
    await assert.rejects(
      () =>
        stoppable(job(randomUUID()), async () => {
          throw new Error('the network went away')
        }),
      'the network went away',
    )
  })

  test('stoppableFetch starts nothing once aborted', async ({ assert }) => {
    let calls = 0
    const controller = new AbortController()
    const fetchFn = stoppableFetch(async () => {
      calls += 1
      return new Response('ok')
    }, controller.signal)
    await fetchFn('https://example.com')
    controller.abort(new JobStopped())
    await assert.rejects(() => fetchFn('https://example.com'), 'Stopped by the admin')
    assert.equal(calls, 1)
  })

  test('errorTypeOf reads the class, never the message', ({ assert }) => {
    assert.equal(errorTypeOf(['TypeError: bad key sk-123\n    at x']), 'TypeError')
    assert.isNull(errorTypeOf(['someone@example.com refused']))
    assert.isNull(errorTypeOf(['refused by someone']))
    assert.isNull(errorTypeOf([]))
    assert.isNull(errorTypeOf(null))
  })
})
