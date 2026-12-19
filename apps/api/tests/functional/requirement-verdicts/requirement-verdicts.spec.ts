import { gzipSync } from 'node:zlib'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import db from '@adonisjs/lucid/services/db'
import type { CodeMap as CodeMapValue } from '@coreloom-uml/codemap'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { failingModel, MockLanguageModelV4 } from '@coreloom-uml/llm/testing'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import RepositorySandbox from '#app/assistant/services/repository-sandbox'
import type { CodeMapOutput } from '#app/code-maps/validators/code-maps-output'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import PruneRequirementReviewSandboxesJob from '#app/jobs/prune-requirement-review-sandboxes_job'
import LanguageModels from '#app/llm/services/language-models'
import Project from '#app/projects/models/project'
import {
  REQUIREMENT_REVIEW_CAP,
  REQUIREMENT_REVIEW_LIMITS,
  REQUIREMENT_REVIEW_SANDBOX_METADATA,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import {
  acquireReview,
  releaseReview,
} from '#app/requirement-verdicts/services/requirement-review-lock'
import type {
  RequirementReviewEstimateOutput,
  RequirementReviewOutput,
  RequirementVerdictJudgedOutput,
  RequirementVerdictsOutput,
} from '#app/requirement-verdicts/validators/requirement-reviews-output'
import User from '#app/users/models/user'
import { type FakeSourceSandboxes, useFakeSourceSandbox } from '#tests/helpers/fake-source-sandbox'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { captureLogs } from '#tests/helpers/leaks'
import { saveTestLlmKey } from '#tests/helpers/llm-key'

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 100, rules: [] }
const PROVIDER = { kind: 'mistral', model: 'mistral-small-latest' } as const
const REPOSITORY = 'https://github.com/acme/shop'
const COMMIT = 'a'.repeat(40)
/** Planted in the source read, echoed by the model: it must reach no row and no log. */
const SENTINEL = 'Quorvexa-sentinel-0123456789-abcdefghij-XYZ'
const GUARD_FILE = 'apps/api/app/projects/owner-guard.ts'
const CHECK_FILE = 'apps/api/app/billing/check-quota.ts'
const GUARD = `${GUARD_FILE}#ownerGuard`
const CHECK = `${CHECK_FILE}#checkQuota`
const HASH = (n: number) => n.toString(16).padStart(64, '0')

const SOURCES: Record<string, string> = {
  [GUARD_FILE]: [
    "import { assertOwner } from '#app/shared/authorization/assert-owner'",
    '',
    'export function ownerGuard(project, user) {',
    `  // ${SENTINEL}`,
    '  return assertOwner(project, user)',
    '}',
    '',
  ].join('\n'),
  [CHECK_FILE]: [
    'export function checkQuota(account) {',
    '  return account.projects < 10',
    '}',
    '',
  ].join('\n'),
}

/** A small version 2 map of the repository, with content hashes (`checkHash` for `checkQuota`). */
function mapBytes(checkHash = HASH(2)): Buffer {
  const map: CodeMapValue = {
    header: {
      version: 2,
      extractor: { name: 'test', version: '1' },
      repository: REPOSITORY,
      commit: COMMIT,
      nodeCount: 4,
      edgeCount: 2,
    },
    nodes: [
      {
        key: GUARD_FILE,
        name: 'owner-guard.ts',
        path: GUARD_FILE,
        kind: 'file',
        contentHash: HASH(10),
      },
      {
        key: GUARD,
        name: 'ownerGuard',
        path: GUARD_FILE,
        line: 3,
        kind: 'guard',
        contentHash: HASH(1),
      },
      {
        key: CHECK_FILE,
        name: 'check-quota.ts',
        path: CHECK_FILE,
        kind: 'file',
        contentHash: HASH(11),
      },
      {
        key: CHECK,
        name: 'checkQuota',
        path: CHECK_FILE,
        line: 1,
        kind: 'function',
        contentHash: checkHash,
      },
    ],
    edges: [
      { from: GUARD_FILE, to: GUARD, kind: 'contains', confidence: 'extracted' },
      { from: CHECK_FILE, to: CHECK, kind: 'contains', confidence: 'extracted' },
    ],
  }
  return gzipSync(JSON.stringify(map))
}

const USAGE = {
  inputTokens: { total: 1000, noCache: 1000, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 100, text: 100, reasoning: undefined },
}

/** A model that echoes the sentinel everywhere it may, and counts its calls. */
function echoingModel() {
  const calls: string[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      calls.push(JSON.stringify(options.prompt))
      const answer = {
        verdict: 'partial',
        comment: `The guard ownerGuard checks ownership with assertOwner. It says ${SENTINEL} in a comment.`,
        missing: [`Nothing logs ${SENTINEL}.`, 'No audit trail of deletions.'],
        evidence: [
          { path: GUARD_FILE, fromLine: 3, toLine: 5 },
          { path: GUARD_FILE, fromLine: 900, toLine: 901 },
          { path: `${SENTINEL}.ts`, fromLine: 1, toLine: 2 },
        ],
      }
      return {
        content: [{ type: 'text', text: JSON.stringify(answer) }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: USAGE,
        warnings: [],
      }
    },
  })
  return { model, calls }
}

function useModel(model: MockLanguageModelV4) {
  app.container.swap(LanguageModels, () => {
    const fake = new LanguageModels()
    fake.create = () => model
    return fake
  })
}

function useSandboxes(): FakeSourceSandboxes {
  return useFakeSourceSandbox((read) => SOURCES[read.path] ?? null)
}

async function owner(client: Client) {
  const user = await User.create({
    email: `requirement-verdicts-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  await saveTestLlmKey(user)
  for (const flag of [
    FeatureFlagKey.CodeMaps,
    FeatureFlagKey.DesignRecords,
    FeatureFlagKey.RequirementVerdicts,
  ]) {
    await updateFlag(flag, ON, user)
  }
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  await upload(client, user, project.id)
  return { user, project }
}

async function upload(client: Client, user: User, projectId: number, bytes = mapBytes()) {
  const response = await client
    .post(`/projects/${projectId}/code-maps`)
    .headers(json)
    .loginAs(user)
    .file('file', bytes, { filename: 'map.json.gz' })
  response.assertStatus(201)
  return (response.body() as { codeMap: CodeMapOutput }).codeMap
}

/** A `must` functional requirement linked by hand to `codeKey`. */
async function linkedRequirement(client: Client, user: User, projectId: number, codeKey: string) {
  const created = await client
    .post(`/projects/${projectId}/requirements`)
    .headers(json)
    .loginAs(user)
    .json({ category: 'functional', priority: 'must', statement: `It holds for ${codeKey}.` })
  created.assertStatus(201)
  const id = (created.body() as { requirement: { id: number } }).requirement.id
  const linked = await client
    .post(`/requirements/${id}/code-links`)
    .headers(json)
    .loginAs(user)
    .json({ codeKey })
  linked.assertStatus(201)
  return id
}

async function openReview(client: Client, user: User, projectId: number, capUsd?: number) {
  const response = await client
    .post(`/projects/${projectId}/requirement-reviews`)
    .headers(json)
    .loginAs(user)
    .json({ provider: PROVIDER, ...(capUsd !== undefined ? { capUsd } : {}) })
  response.assertStatus(201)
  return (response.body() as { review: RequirementReviewOutput }).review
}

function judge(client: Client, user: User, reviewId: number, requirementId: number) {
  return client
    .post(`/requirement-reviews/${reviewId}/verdicts`)
    .headers(json)
    .loginAs(user)
    .json({ requirementId, locale: 'en' })
}

async function verdicts(client: Client, user: User, projectId: number) {
  const response = await client
    .get(`/projects/${projectId}/requirement-verdicts`)
    .headers(json)
    .loginAs(user)
  response.assertStatus(200)
  return (response.body() as RequirementVerdictsOutput).verdicts
}

test.group('Requirement verdicts', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })
  group.each.teardown(() => {
    app.container.restore(LanguageModels)
    app.container.restore(RepositorySandbox)
  })

  test('a session clones once, cut off; a verdict is stored without a word of the source anywhere', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, GUARD)

    const logs = captureLogs()
    let response: Awaited<ReturnType<typeof judge>>
    let review: RequirementReviewOutput
    try {
      review = await openReview(client, user, project.id)
      response = await judge(client, user, review.id, requirementId)
    } finally {
      logs.restore()
    }
    assert.deepEqual(sandboxes.created, [
      {
        timeoutMs: REQUIREMENT_REVIEW_LIMITS.idleMs,
        onTimeout: 'kill',
        metadata: { ...REQUIREMENT_REVIEW_SANDBOX_METADATA },
      },
    ])
    assert.equal(review.capUsd, REQUIREMENT_REVIEW_CAP.defaultUsd)
    assert.isTrue(review.sandboxHeld)
    // One clone; cut off right after it, and again on resume before any read.
    assert.lengthOf(sandboxes.fetches, 1)
    assert.equal(sandboxes.fetches[0]?.REPO_COMMIT, COMMIT)
    assert.deepEqual(sandboxes.events, [
      'fetch',
      'isolate',
      'resume',
      'isolate',
      'read',
      `rest ${String(REQUIREMENT_REVIEW_LIMITS.idleMs)}`,
    ])
    assert.deepEqual(sandboxes.refusedWrites, [])

    response.assertStatus(200)
    const body = response.body() as RequirementVerdictJudgedOutput
    assert.equal(calls.length, 1)
    assert.include(calls[0], SENTINEL, 'the model read the source')
    assert.equal(body.verdict.verdict, 'partial')
    assert.deepEqual(body.verdict.evidence, [
      {
        path: GUARD_FILE,
        fromLine: 3,
        toLine: 5,
        url: `${REPOSITORY}/blob/${COMMIT}/${GUARD_FILE}#L3-L5`,
      },
    ])
    assert.equal(body.dropped.evidence, 2)
    assert.equal(body.verdict.comment, 'The guard ownerGuard checks ownership with assertOwner.')
    assert.deepEqual(body.verdict.missing, ['No audit trail of deletions.'])
    assert.isFalse(body.verdict.stale)
    assert.equal(body.review.calls, 1)
    assert.isAbove(body.review.spentUsd, 0)
    assert.deepEqual(body.review.tokens, {
      input: 1000,
      cachedInput: 0,
      cacheWrite: 0,
      output: 100,
    })

    for (const table of ['requirement_code_links', 'requirement_reviews', 'requirement_verdicts']) {
      const rows = await db.from(table).select('*')
      assert.isAbove(rows.length, 0, table)
      assert.notInclude(JSON.stringify(rows), SENTINEL, table)
      assert.notInclude(JSON.stringify(rows), 'assertOwner(project, user)', table)
    }
    const logged = logs.lines.join('\n')
    assert.include(logged, 'requirement verdict')
    assert.notInclude(logged, SENTINEL)
    assert.notInclude(logged, GUARD_FILE)
    assert.notInclude(logged, 'ownerGuard')
  })

  test('a second map with one linked file changed marks only that requirement stale', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const guarded = await linkedRequirement(client, user, project.id, GUARD)
    const quota = await linkedRequirement(client, user, project.id, CHECK)
    const review = await openReview(client, user, project.id)
    ;(await judge(client, user, review.id, guarded)).assertStatus(200)
    ;(await judge(client, user, review.id, quota)).assertStatus(200)
    assert.deepEqual(
      (await verdicts(client, user, project.id)).map((v) => v.stale),
      [false, false],
    )

    await upload(client, user, project.id, mapBytes(HASH(99)))
    const after = await verdicts(client, user, project.id)
    const staleOf = Object.fromEntries(after.map((v) => [v.requirementId, v.stale]))
    assert.deepEqual(staleOf, { [guarded]: false, [quota]: true })

    // The session's map is no longer the newest: a new verdict there is stored already stale.
    const again = await judge(client, user, review.id, guarded)
    again.assertStatus(200)
    assert.isTrue((again.body() as RequirementVerdictJudgedOutput).verdict.stale)
  })

  test('past the cap the next verdict answers 409 cap_reached, calls no model and reads nothing', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, GUARD)
    const review = await openReview(client, user, project.id, 1)
    await RequirementReview.query().where('id', review.id).update({ spentUsd: 0.99 })

    const response = await judge(client, user, review.id, requirementId)
    response.assertStatus(409)
    assert.equal((response.body() as { error: { code: string } }).error.code, 'cap_reached')
    assert.equal(calls.length, 0)
    assert.notInclude(sandboxes.events, 'resume')
    assert.notInclude(sandboxes.events, 'read')
  })

  test('a provider failure answers 502 with a reason and still counts the prompt', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    useModel(failingModel(new Error('provider down')))
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, GUARD)
    const review = await openReview(client, user, project.id)
    const response = await judge(client, user, review.id, requirementId)
    response.assertStatus(502)
    assert.properties(response.body() as object, ['reason'])
    const row = await RequirementReview.findOrFail(review.id)
    assert.equal(row.calls, 1)
    assert.isAbove(row.inputTokens, 0)
    assert.deepEqual(await verdicts(client, user, project.id), [])
  })

  test('a gone sandbox answers 409 sandbox_gone; reopening clones again and the verdict runs', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, GUARD)
    const review = await openReview(client, user, project.id)
    sandboxes.expire('sbx-source')

    const gone = await judge(client, user, review.id, requirementId)
    gone.assertStatus(409)
    assert.equal((gone.body() as { error: { code: string } }).error.code, 'sandbox_gone')
    assert.isNull((await RequirementReview.findOrFail(review.id)).sandboxId)

    const reopened = await client
      .post(`/projects/${project.id}/requirement-reviews/${review.id}/sandbox`)
      .headers(json)
      .loginAs(user)
    reopened.assertStatus(200)
    assert.lengthOf(sandboxes.fetches, 2)
    ;(await judge(client, user, review.id, requirementId)).assertStatus(200)
  })

  test('one verdict at a time per session (409 busy), and an ended session judges nothing', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, GUARD)
    const review = await openReview(client, user, project.id)
    const holder = await acquireReview(review.id)
    try {
      const busy = await judge(client, user, review.id, requirementId)
      busy.assertStatus(409)
      assert.equal((busy.body() as { error: { code: string } }).error.code, 'busy')
    } finally {
      if (holder) await releaseReview(review.id, holder)
    }

    const ended = await client.delete(`/requirement-reviews/${review.id}`).loginAs(user)
    ended.assertStatus(204)
    assert.include(sandboxes.killedIds, 'sbx-source')
    const after = await judge(client, user, review.id, requirementId)
    after.assertStatus(409)
    assert.equal((after.body() as { error: { code: string } }).error.code, 'ended')
  })

  test('the estimate names the requirements to judge and the most they may cost', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, GUARD)
    const priced = await client
      .get(`/projects/${project.id}/requirement-reviews/estimate`)
      .qs({ kind: 'mistral', model: 'mistral-small-latest' })
      .headers(json)
      .loginAs(user)
    priced.assertStatus(200)
    const body = priced.body() as RequirementReviewEstimateOutput
    assert.deepEqual(body.requirementIds, [requirementId])
    assert.isTrue(body.priced)
    assert.isAbove(body.totalUsd ?? 0, 0)
    assert.equal(body.defaultCapUsd, REQUIREMENT_REVIEW_CAP.defaultUsd)
    const unpriced = await client
      .get(`/projects/${project.id}/requirement-reviews/estimate`)
      .qs({ kind: 'ollama', model: 'llama3' })
      .headers(json)
      .loginAs(user)
    unpriced.assertStatus(200)
    const tokens = unpriced.body() as RequirementReviewEstimateOutput
    assert.isFalse(tokens.priced)
    assert.isNull(tokens.totalUsd)
    assert.equal(tokens.capTokens, REQUIREMENT_REVIEW_CAP.unpricedTokens)
  })

  test('the sweep kills the sandbox of an idle session and forgets it', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    await RequirementReview.query()
      .where('id', review.id)
      .update({ sandboxUsedAt: new Date(Date.now() - REQUIREMENT_REVIEW_LIMITS.idleMs - 1000) })
    const job = new PruneRequirementReviewSandboxesJob()
    ;(job as unknown as { logger: { info: () => void } }).logger = { info: () => {} }
    await job.process()
    assert.include(sandboxes.killedIds, 'sbx-source')
    assert.isNull((await RequirementReview.findOrFail(review.id)).sandboxId)
  })

  test('with requirement-verdicts off every route answers 404; another account reads 404', async ({
    client,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, GUARD)
    const review = await openReview(client, user, project.id)
    ;(await judge(client, user, review.id, requirementId)).assertStatus(200)
    const [verdict] = await verdicts(client, user, project.id)
    const stranger = await User.create({
      email: `stranger-${Math.random().toString(36).slice(2)}@example.com`,
      password: 'a-very-strong-passphrase',
    })
    const routes = (who: User) => [
      client
        .get(`/projects/${project.id}/requirement-reviews/estimate`)
        .qs(PROVIDER)
        .headers(json)
        .loginAs(who),
      client
        .post(`/projects/${project.id}/requirement-reviews`)
        .headers(json)
        .loginAs(who)
        .json({ provider: PROVIDER }),
      client
        .post(`/projects/${project.id}/requirement-reviews/${review.id}/sandbox`)
        .headers(json)
        .loginAs(who),
      client.get(`/requirement-reviews/${review.id}`).headers(json).loginAs(who),
      judge(client, who, review.id, requirementId),
      client.get(`/projects/${project.id}/requirement-verdicts`).headers(json).loginAs(who),
      client
        .patch(`/requirement-verdicts/${verdict?.id}`)
        .headers(json)
        .loginAs(who)
        .json({ resolution: 'done' }),
      client.delete(`/requirement-reviews/${review.id}`).headers(json).loginAs(who),
    ]
    for (const response of await Promise.all(routes(stranger))) response.assertStatus(404)

    await updateFlag(FeatureFlagKey.RequirementVerdicts, OFF, user)
    for (const request of routes(user)) (await request).assertStatus(404)
  })

  test('the owner resolves a verdict', async ({ client, assert }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, GUARD)
    const review = await openReview(client, user, project.id)
    ;(await judge(client, user, review.id, requirementId)).assertStatus(200)
    const [verdict] = await verdicts(client, user, project.id)
    assert.equal(verdict?.resolution, 'open')
    const response = await client
      .patch(`/requirement-verdicts/${verdict?.id}`)
      .headers(json)
      .loginAs(user)
      .json({ resolution: 'dismissed' })
    response.assertStatus(200)
    assert.equal((await verdicts(client, user, project.id))[0]?.resolution, 'dismissed')
  })
})
