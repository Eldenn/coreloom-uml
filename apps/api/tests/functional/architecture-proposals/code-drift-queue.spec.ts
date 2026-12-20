import { gzipSync } from 'node:zlib'
import type { Logger } from '@adonisjs/core/logger'
import drive from '@adonisjs/drive/services/main'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { CreatedApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'
import { driftJobId } from '#app/architecture-proposals/constants/code-drift'
import { MAP_EXIT } from '#app/assistant/services/repository-commands'
import { CodeMapSource, CodeMapStatus } from '#app/code-maps/constants/code-map'
import CodeMap from '#app/code-maps/models/code-map'
import type { CodeMapOutput } from '#app/code-maps/validators/code-maps-output'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import ComputeArchitectureDriftJob from '#app/jobs/compute-architecture-drift_job'
import ImportGithubCodeMapJob from '#app/jobs/import-github-code-map_job'
import type Project from '#app/projects/models/project'
import type User from '#app/users/models/user'
import { driftSetup, FIRST_MAP } from '#tests/helpers/drift-maps'
import { type FakeMapSandboxes, useFakeMapSandboxes } from '#tests/helpers/fake-map-sandbox'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { json } from '#tests/helpers/model-views'
import { stubDispatch } from '#tests/helpers/webhooks'

/*
 * `ComputeArchitectureDriftJob` is queued at the one moment a map becomes ready (`codeMapReady`),
 * whatever its source: an upload from the web, `map push` from a CLI, a GitHub import; never for
 * a failed import, never while a flag is off, and never so that the map would fail. The job's
 * dispatch is stubbed: nothing reaches Redis.
 */

type Client = Parameters<typeof driftSetup>[0]

const OFF = { enabled: false, rollout: 0, rules: [] }

function upload(client: Client, project: Project, auth: { user: User } | { bearer: string }) {
  const request = client.post(`/projects/${project.id}/code-maps`)
  const authed =
    'user' in auth
      ? request.headers(json).loginAs(auth.user)
      : request.headers({ ...json, authorization: `Bearer ${auth.bearer}` })
  return authed.file('file', gzipSync(JSON.stringify(FIRST_MAP)), { filename: 'map.json.gz' })
}

async function writeToken(client: Client, user: User) {
  const token = await client
    .post('/account/api-tokens')
    .headers(json)
    .loginAs(user)
    .json({ name: 'CI', abilities: ['read', 'write'], expiresInDays: 30 })
  token.assertStatus(201)
  return (token.body() as CreatedApiTokenOutput).secret
}

function pendingGithubMap(project: Project) {
  return CodeMap.create({
    projectId: project.id,
    userId: project.userId,
    source: CodeMapSource.Github,
    repositoryUrl: 'https://github.com/acme/shop',
    branch: null,
    commitSha: null,
    extractor: 'graphify',
    extractorVersion: '0.9.108',
    status: CodeMapStatus.Pending,
    failureReason: null,
    nodeCount: 0,
    edgeCount: 0,
    storageKey: null,
  })
}

/** Runs the import the way the worker does (one attempt of three). */
async function runImport(codeMapId: number) {
  const job = new ImportGithubCodeMapJob()
  job.data = { codeMapId }
  job.logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger
  job.job = { attemptsMade: 0, opts: { attempts: 3 } } as unknown as typeof job.job
  await job.process()
}

test.group('Architecture drift: queued when a map becomes ready', (group) => {
  let queued: ReturnType<typeof stubDispatch>
  let sandboxes: FakeMapSandboxes
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    queued = stubDispatch(ComputeArchitectureDriftJob)
    const fake = useFakeMapSandboxes()
    sandboxes = fake.sandboxes
    return () => {
      fake.restore()
      queued.restore()
      drive.restore()
    }
  })

  test('after an upload from the web and a map push from a CLI, with the map id only', async ({
    client,
    assert,
  }) => {
    const { user, project } = await driftSetup(client, 'drift-queue-upload@example.com')

    const web = await upload(client, project, { user })
    web.assertStatus(201)
    const pushed = await upload(client, project, { bearer: await writeToken(client, user) })
    pushed.assertStatus(201)

    const ids = [web, pushed].map(
      (response) => (response.body() as { codeMap: CodeMapOutput }).codeMap.id,
    )
    assert.deepEqual(
      queued.sent,
      ids.map((codeMapId) => ({ codeMapId })),
    )
    assert.deepEqual(
      queued.options.map((options) => options.jobId),
      ids.map(driftJobId),
    )
    assert.deepEqual(
      (await CodeMap.query().whereIn('id', ids).orderBy('id')).map((row) => row.source),
      [CodeMapSource.Upload, CodeMapSource.Cli],
    )
  })

  test('after a GitHub import, never after a failed one', async ({ client, assert }) => {
    const { project } = await driftSetup(client, 'drift-queue-github@example.com')
    const imported = await pendingGithubMap(project)

    await runImport(imported.id)
    assert.equal((await CodeMap.findOrFail(imported.id)).status, CodeMapStatus.Ready)
    assert.deepEqual(queued.sent, [{ codeMapId: imported.id }])

    const failed = await pendingGithubMap(project)
    sandboxes.map = { exitCode: MAP_EXIT.tooManyFiles, output: '' }
    await runImport(failed.id)
    assert.equal((await CodeMap.findOrFail(failed.id)).status, CodeMapStatus.Failed)
    assert.deepEqual(queued.sent, [{ codeMapId: imported.id }])
  })

  test('not while one of the three flags is off for the map owner', async ({ client, assert }) => {
    const { user, project } = await driftSetup(client, 'drift-queue-off@example.com')
    await updateFlag(FeatureFlagKey.ArchitectureAgents, OFF, user)

    ;(await upload(client, project, { user })).assertStatus(201)

    assert.deepEqual(queued.sent, [])
  })

  test('a queue that fails or never answers leaves the map ready, in bounded time', async ({
    client,
    assert,
  }) => {
    const { user, project } = await driftSetup(client, 'drift-queue-down@example.com')
    queued.restore()
    queued = stubDispatch(ComputeArchitectureDriftJob, { fail: true })
    ;(await upload(client, project, { user })).assertStatus(201)

    queued.restore()
    queued = stubDispatch(ComputeArchitectureDriftJob, { hang: true })
    const started = performance.now()
    const response = await upload(client, project, { user })
    response.assertStatus(201)
    assert.isBelow(performance.now() - started, 10_000)
    const { codeMap } = response.body() as { codeMap: CodeMapOutput }
    assert.equal(codeMap.status, CodeMapStatus.Ready)
  }).timeout(20_000)
})
