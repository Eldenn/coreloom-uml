import { readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import db from '@adonisjs/lucid/services/db'
import {
  buildArchitectureGraph,
  type CodeMap as CodeMapValue,
  parseCodeMap,
} from '@coreloom-uml/codemap'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { failingModel, MockLanguageModelV4 } from '@coreloom-uml/llm/testing'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { DateTime } from 'luxon'
import { AI_RUN_LIMITS, AiRunKind, AiRunOutcome, AiRunStatus } from '#app/ai-runs/constants/ai-runs'
import AiRun from '#app/ai-runs/models/ai-run'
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
  acquireOpening,
  acquireReview,
  releaseOpening,
  releaseReview,
} from '#app/requirement-verdicts/services/requirement-review-lock'
import { reviewSandboxMetadata } from '#app/requirement-verdicts/services/requirement-review-session'
import { callBoundUsd, VERDICT_CALL } from '#app/requirement-verdicts/services/review-cost'
import { reserveCall } from '#app/requirement-verdicts/services/review-spend'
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
const PASSWORD = 'a-very-strong-passphrase'
const PROVIDER = { kind: 'mistral', model: 'mistral-small-latest' } as const
const REPOSITORY = 'https://github.com/acme/shop'
const COMMIT = 'a'.repeat(40)
const OTHER_COMMIT = 'b'.repeat(40)
/** Planted in the source read, echoed by the model: it must reach no row and no log. */
const SENTINEL = 'Quorvexa-sentinel-0123456789-abcdefghij-XYZ'

const COMMITTED_MAP = readFileSync(
  app.makePath('../../packages/codemap/fixtures/coreloom-uml-map.json.gz'),
)

/** The repository's own map (real extractor output), labelled with our repository and commit. */
function committedMap(commit = COMMIT): CodeMapValue {
  const parsed = parseCodeMap(JSON.parse(gunzipSync(COMMITTED_MAP).toString('utf8')))
  if (!parsed.ok) throw new Error('the committed map no longer reads')
  parsed.map.header = { ...parsed.map.header, repository: REPOSITORY, commit }
  return parsed.map
}

/** What the tests link: a process (read at its handler), an entity (at its model), a folder. */
const TARGETS = (() => {
  const map = committedMap()
  const graph = buildArchitectureGraph(map)
  const byKey = new Map(map.nodes.map((node) => [node.key, node]))
  const entity = graph.nodes.find(
    (node) =>
      node.kind === 'entity' &&
      node.path !== undefined &&
      node.codeKeys?.some((key) => key !== node.key && byKey.get(key)?.path === node.path),
  )
  const process = graph.processes.find(
    (candidate) =>
      candidate.route !== undefined &&
      candidate.steps[0] !== undefined &&
      candidate.steps[0].key !== candidate.key &&
      candidate.steps[0].path !== undefined &&
      byKey.get(candidate.steps[0].key)?.contentHash !== undefined,
  )
  const folder = graph.nodes.find((node) => node.kind === 'domain' || node.kind === 'module')
  if (!entity?.path || !process?.steps[0]?.path || !folder) {
    throw new Error('the committed map holds no entity, process or folder to link')
  }
  const model = entity.codeKeys?.find(
    (key) => key !== entity.key && byKey.get(key)?.path === entity.path,
  ) as string
  return {
    process: { key: process.key, entry: process.steps[0].key, path: process.steps[0].path },
    entity: { key: entity.key, model, path: entity.path },
    folder: folder.key,
  }
})()

/** A map of `commit` with these nodes' content hashes changed (or all removed). */
function changedMap(
  commit: string,
  change: { rehash?: string[]; noHashes?: boolean } = {},
): Buffer {
  const map = committedMap(commit)
  for (const node of map.nodes) {
    if (change.noHashes) delete node.contentHash
    else if (change.rehash?.includes(node.key)) node.contentHash = 'f'.repeat(64)
  }
  return gzipSync(JSON.stringify(map))
}

/** Any file the tests read: numbered lines, the sentinel on a few of them. */
function sourceOf(path: string): string {
  return Array.from({ length: 400 }, (_, i) =>
    i % 40 === 5
      ? `  // ${SENTINEL}`
      : `  const value${String(i)} = compute${String(i)}(input) // ${path.length}`,
  ).join('\n')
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
      const path = TARGETS.process.path
      const answer = {
        verdict: 'partial',
        comment: `The handler checks the account first. It says ${SENTINEL} in a comment.`,
        missing: [`Nothing logs ${SENTINEL}.`, 'No audit trail of deletions.'],
        evidence: [
          { path, fromLine: 6, toLine: 8 },
          { path, fromLine: 900, toLine: 901 },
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

/** A model that answers something that is not the object asked for, billed all the same. */
function invalidModel() {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: 'text', text: 'not json' }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: USAGE,
      warnings: [],
    }),
  })
}

function useModel(model: MockLanguageModelV4 | ReturnType<typeof failingModel>) {
  app.container.swap(LanguageModels, () => {
    const fake = new LanguageModels()
    fake.create = () => model as never
    return fake
  })
}

function useSandboxes(): FakeSourceSandboxes {
  return useFakeSourceSandbox((read) => sourceOf(read.path))
}

const FLAGS = [
  FeatureFlagKey.CodeMaps,
  FeatureFlagKey.DesignRecords,
  FeatureFlagKey.RequirementVerdicts,
] as const

async function account(email: string) {
  const user = await User.create({ email, password: PASSWORD })
  await saveTestLlmKey(user)
  for (const flag of FLAGS) await updateFlag(flag, ON, user)
  return user
}

const unique = () => Math.random().toString(36).slice(2)

async function owner(client: Client, map = changedMap(COMMIT)) {
  const user = await account(`requirement-verdicts-${unique()}@example.com`)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  await upload(client, user, project.id, map)
  return { user, project }
}

async function upload(client: Client, user: User, projectId: number, bytes: Buffer) {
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
    .json({ category: 'functional', priority: 'must', statement: `It holds for ${unique()}.` })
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

function open(client: Client, user: User, projectId: number, body: object = {}) {
  return client
    .post(`/projects/${projectId}/requirement-reviews`)
    .headers(json)
    .loginAs(user)
    .json({ provider: PROVIDER, ...body })
}

async function runningRun(userId: number, projectId: number) {
  return AiRun.create({
    userId,
    projectId,
    kind: AiRunKind.CodeRules,
    status: AiRunStatus.Running,
    providerKind: PROVIDER.kind,
    providerModel: PROVIDER.model,
    capUsd: 1,
    params: {},
    progressDone: 0,
    progressTotal: 1,
    outcome: null,
  })
}

async function sweep() {
  const job = new PruneRequirementReviewSandboxesJob()
  ;(job as unknown as { logger: { info: () => void } }).logger = { info: () => {} }
  await job.process()
}

async function openReview(client: Client, user: User, projectId: number, capUsd?: number) {
  const response = await open(client, user, projectId, capUsd !== undefined ? { capUsd } : {})
  response.assertStatus(201)
  return (response.body() as { review: RequirementReviewOutput }).review
}

function judge(
  client: Client,
  user: User,
  reviewId: number,
  requirementId: number,
  provider: { kind: string; model: string } = PROVIDER,
) {
  return client
    .post(`/requirement-reviews/${reviewId}/verdicts`)
    .headers(json)
    .loginAs(user)
    .json({ requirementId, provider, locale: 'en' })
}

async function verdicts(client: Client, user: User, projectId: number) {
  const response = await client
    .get(`/projects/${projectId}/requirement-verdicts`)
    .headers(json)
    .loginAs(user)
  response.assertStatus(200)
  return (response.body() as RequirementVerdictsOutput).verdicts
}

const codeOf = (response: { body(): unknown }) =>
  (response.body() as { error: { code: string } }).error.code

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
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)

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
        metadata: reviewSandboxMetadata(),
      },
    ])
    assert.equal(review.capUsd, REQUIREMENT_REVIEW_CAP.defaultUsd)
    assert.isTrue(review.sandboxHeld)
    assert.isFalse(review.expired)
    // One clone; cut off right after it, and again on resume before any read; killed, not
    // paused, should E2B refuse the next delay.
    assert.lengthOf(sandboxes.fetches, 1)
    assert.equal(sandboxes.fetches[0]?.REPO_COMMIT, COMMIT)
    assert.deepEqual(sandboxes.events, [
      'fetch',
      'isolate',
      'resume',
      'isolate',
      'read',
      `rest ${String(REQUIREMENT_REVIEW_LIMITS.idleMs)} kill`,
    ])
    assert.deepEqual(sandboxes.resumed[0], {
      sandboxId: 'sbx-source',
      timeoutMs: REQUIREMENT_REVIEW_LIMITS.idleMs,
      requestTimeoutMs: REQUIREMENT_REVIEW_LIMITS.resumeTimeoutMs,
    })
    assert.deepEqual(sandboxes.refusedWrites, [])

    response.assertStatus(200)
    const body = response.body() as RequirementVerdictJudgedOutput
    assert.equal(calls.length, 1)
    assert.include(calls[0], SENTINEL, 'the model read the source')
    assert.equal(body.verdict.verdict, 'partial')
    assert.deepEqual(body.verdict.evidence, [
      {
        path: TARGETS.process.path,
        fromLine: 6,
        toLine: 8,
        url: `${REPOSITORY}/blob/${COMMIT}/${TARGETS.process.path}#L6-L8`,
      },
    ])
    assert.equal(body.dropped.evidence, 2)
    assert.equal(body.verdict.comment, 'The handler checks the account first.')
    assert.deepEqual(body.verdict.missing, ['No audit trail of deletions.'])
    assert.isFalse(body.verdict.stale)
    assert.equal(body.review.calls, 1)
    // The reservation was settled: what was measured, priced.
    assert.deepEqual(body.review.tokens, {
      input: 1000,
      cachedInput: 0,
      cacheWrite: 0,
      output: 100,
    })
    assert.isAbove(body.review.spentUsd, 0)
    assert.isBelow(body.review.spentUsd, callBoundUsd(PROVIDER.kind, PROVIDER.model) ?? 0)

    for (const table of ['requirement_code_links', 'requirement_reviews', 'requirement_verdicts']) {
      const rows = await db.from(table).select('*')
      assert.isAbove(rows.length, 0, table)
      assert.notInclude(JSON.stringify(rows), SENTINEL, table)
      assert.notInclude(JSON.stringify(rows), 'compute7(input)', table)
    }
    const logged = logs.lines.join('\n')
    assert.include(logged, 'requirement verdict')
    assert.notInclude(logged, SENTINEL)
    assert.notInclude(logged, TARGETS.process.path)
    assert.notInclude(logged, TARGETS.process.key)
  })

  test('staleness: a changed model or a changed neighbour makes the verdict stale', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const processed = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const entity = await linkedRequirement(client, user, project.id, TARGETS.entity.key)
    const review = await openReview(client, user, project.id)
    ;(await judge(client, user, review.id, processed)).assertStatus(200)
    ;(await judge(client, user, review.id, entity)).assertStatus(200)
    const stored = await db.from('requirement_verdicts').select('requirement_id', 'read_nodes')
    const readOf = new Map(
      stored.map((row) => [
        row.requirement_id as number,
        (row.read_nodes as { codeKey: string }[]).map((node) => node.codeKey),
      ]),
    )
    // The file, and the node read in it: the handler, the model.
    assert.sameMembers(readOf.get(processed) ?? [], [TARGETS.process.path, TARGETS.process.entry])
    assert.sameMembers(readOf.get(entity) ?? [], [TARGETS.entity.path, TARGETS.entity.model])

    // Only the entity's model changed: its verdict goes stale, the process's stays.
    await upload(
      client,
      user,
      project.id,
      changedMap(OTHER_COMMIT, { rehash: [TARGETS.entity.model] }),
    )
    let staleOf = Object.fromEntries(
      (await verdicts(client, user, project.id)).map((v) => [v.requirementId, v.stale]),
    )
    assert.deepEqual(staleOf, { [processed]: false, [entity]: true })

    // Only the handler's file changed (a neighbouring method): the process's verdict goes stale.
    await upload(
      client,
      user,
      project.id,
      changedMap('c'.repeat(40), { rehash: [TARGETS.entity.model, TARGETS.process.path] }),
    )
    staleOf = Object.fromEntries(
      (await verdicts(client, user, project.id)).map((v) => [v.requirementId, v.stale]),
    )
    assert.deepEqual(staleOf, { [processed]: true, [entity]: true })
  })

  test('staleness: a map of the same commit without hashes leaves the verdict current', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const review = await openReview(client, user, project.id)
    ;(await judge(client, user, review.id, requirementId)).assertStatus(200)
    await upload(client, user, project.id, changedMap(COMMIT, { noHashes: true }))
    assert.isFalse((await verdicts(client, user, project.id))[0]?.stale)
    // Another commit without hashes cannot tell the code unchanged.
    await upload(client, user, project.id, changedMap(OTHER_COMMIT, { noHashes: true }))
    assert.isTrue((await verdicts(client, user, project.id))[0]?.stale)
  })

  test('a verdict on a map no longer the newest is judged against the newest one', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const processed = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const entity = await linkedRequirement(client, user, project.id, TARGETS.entity.key)
    const review = await openReview(client, user, project.id)
    // A newer map, of another commit, where only the entity's model changed.
    await upload(
      client,
      user,
      project.id,
      changedMap(OTHER_COMMIT, { rehash: [TARGETS.entity.model] }),
    )
    const same = await judge(client, user, review.id, processed)
    same.assertStatus(200)
    assert.isFalse((same.body() as RequirementVerdictJudgedOutput).verdict.stale)
    const changed = await judge(client, user, review.id, entity)
    changed.assertStatus(200)
    assert.isTrue((changed.body() as RequirementVerdictJudgedOutput).verdict.stale)
  })

  test('the cap: a call that still fits passes, the next one is refused before any read or call', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const first = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const second = await linkedRequirement(client, user, project.id, TARGETS.entity.key)
    const review = await openReview(client, user, project.id, 1)
    ;(await judge(client, user, review.id, first)).assertStatus(200)
    // What was spent so far leaves exactly one call's bound under the cap.
    const bound = callBoundUsd(PROVIDER.kind, PROVIDER.model) ?? 0
    await RequirementReview.query()
      .where('id', review.id)
      .update({ spentUsd: Math.round((1 - bound) * 1e6) / 1e6 })
    ;(await judge(client, user, review.id, second)).assertStatus(200)
    assert.equal(calls.length, 2)

    const reads = sandboxes.runs.length
    const refused = await judge(client, user, review.id, first)
    refused.assertStatus(409)
    assert.equal(codeOf(refused), 'cap_reached')
    assert.equal(calls.length, 2, 'no model call')
    assert.equal(sandboxes.runs.length, reads, 'nothing read')
    const row = await RequirementReview.findOrFail(review.id)
    assert.equal(row.calls, 2)
    assert.isAtMost(row.spentUsd, 1)
  })

  test('the cap is reserved in the database: two calls at once cannot both pass it', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id, 1)
    const bound = callBoundUsd(PROVIDER.kind, PROVIDER.model) ?? 0
    await RequirementReview.query()
      .where('id', review.id)
      .update({ spentUsd: Math.round((1 - bound * 1.5) * 1e6) / 1e6 })
    const answers = await Promise.all([
      reserveCall(review.id, VERDICT_CALL),
      reserveCall(review.id, VERDICT_CALL),
    ])
    assert.sameMembers(
      answers.map((answer) => ('refused' in answer ? answer.refused : 'reserved')),
      ['reserved', 'cap_reached'],
    )
  })

  test('failures count: a provider error, a timeout and an answer that is not the object', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const review = await openReview(client, user, project.id)

    useModel(failingModel(new Error('provider down')))
    const down = await judge(client, user, review.id, requirementId)
    down.assertStatus(502)
    assert.properties(down.body() as object, ['reason'])
    let row = await RequirementReview.findOrFail(review.id)
    assert.equal(row.calls, 1)
    assert.isAbove(row.inputTokens, 0)
    assert.equal(row.outputTokens, REQUIREMENT_REVIEW_LIMITS.outputTokens)

    useModel(failingModel(Object.assign(new Error('slow'), { name: 'TimeoutError' })))
    const slow = await judge(client, user, review.id, requirementId)
    slow.assertStatus(502)
    assert.equal((slow.body() as { reason: string }).reason, 'timeout')
    row = await RequirementReview.findOrFail(review.id)
    assert.equal(row.calls, 2)

    useModel(invalidModel())
    const invalid = await judge(client, user, review.id, requirementId)
    invalid.assertStatus(502)
    row = await RequirementReview.findOrFail(review.id)
    assert.equal(row.calls, 3)
    assert.equal(row.outputTokens, 2 * REQUIREMENT_REVIEW_LIMITS.outputTokens + 100)
    assert.deepEqual(await verdicts(client, user, project.id), [])
  })

  test('a refusal before the call gives the reservation back', async ({ client, assert }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    const linked = await linkedRequirement(client, user, project.id, TARGETS.folder)
    const review = await openReview(client, user, project.id)
    const response = await judge(client, user, review.id, linked)
    response.assertStatus(422)
    assert.equal(codeOf(response), 'nothing_read')
    const row = await RequirementReview.findOrFail(review.id)
    assert.equal(row.calls, 0)
    assert.equal(row.inputTokens, 0)
    assert.equal(row.spentUsd, 0)
  })

  test('the provider sent must be the session’s, and an old session is refused', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const review = await openReview(client, user, project.id)
    const other = await judge(client, user, review.id, requirementId, {
      kind: 'mistral',
      model: 'mistral-large-latest',
    })
    other.assertStatus(409)
    assert.equal(codeOf(other), 'provider_changed')

    await RequirementReview.query()
      .where('id', review.id)
      .update({
        createdAt: DateTime.now()
          .minus({ milliseconds: REQUIREMENT_REVIEW_LIMITS.maxAgeMs + 1000 })
          .toJSDate(),
      })
    const old = await judge(client, user, review.id, requirementId)
    old.assertStatus(409)
    assert.equal(codeOf(old), 'expired')
    const reopened = await client
      .post(`/projects/${project.id}/requirement-reviews/${review.id}/sandbox`)
      .headers(json)
      .loginAs(user)
    reopened.assertStatus(409)
    assert.equal(codeOf(reopened), 'expired')
    // The sweep kills an expired session's sandbox.
    const job = new PruneRequirementReviewSandboxesJob()
    ;(job as unknown as { logger: { info: () => void } }).logger = { info: () => {} }
    await job.process()
    assert.include(sandboxes.killedIds, 'sbx-source')
  })

  test('a gone sandbox answers 409 sandbox_gone; reopening clones again and the verdict runs', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const review = await openReview(client, user, project.id)
    sandboxes.expire('sbx-source')

    const gone = await judge(client, user, review.id, requirementId)
    gone.assertStatus(409)
    assert.equal(codeOf(gone), 'sandbox_gone')
    assert.isNull((await RequirementReview.findOrFail(review.id)).sandboxId)
    assert.equal((await RequirementReview.findOrFail(review.id)).calls, 0)

    const reopened = await client
      .post(`/projects/${project.id}/requirement-reviews/${review.id}/sandbox`)
      .headers(json)
      .loginAs(user)
    reopened.assertStatus(200)
    assert.lengthOf(sandboxes.fetches, 2)
    ;(await judge(client, user, review.id, requirementId)).assertStatus(200)
  })

  test('one at a time: a verdict or reopening per session, an opening per account', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const review = await openReview(client, user, project.id)
    const slot = await acquireReview(review.id)
    try {
      const busy = await judge(client, user, review.id, requirementId)
      busy.assertStatus(409)
      assert.equal(codeOf(busy), 'busy')
      const reopen = await client
        .post(`/projects/${project.id}/requirement-reviews/${review.id}/sandbox`)
        .headers(json)
        .loginAs(user)
      reopen.assertStatus(409)
      assert.equal(codeOf(reopen), 'busy')
    } finally {
      if (slot) await releaseReview(review.id, slot)
    }
    const opening = await acquireOpening(user.id)
    try {
      const busy = await open(client, user, project.id)
      busy.assertStatus(409)
      assert.equal(codeOf(busy), 'busy')
    } finally {
      if (opening) await releaseOpening(user.id, opening)
    }
  })

  test('one open session per project: a new one ends the last, and the database holds it', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const first = await openReview(client, user, project.id)
    const second = await openReview(client, user, project.id)
    const firstRow = await RequirementReview.findOrFail(first.id)
    assert.isNotNull(firstRow.endedAt)
    assert.isNull(firstRow.sandboxId)
    assert.include(sandboxes.killedIds, 'sbx-source')
    assert.isNull((await RequirementReview.findOrFail(second.id)).endedAt)
    // Anything that would still get through is refused by the partial unique index.
    await assert.rejects(() =>
      RequirementReview.create({
        projectId: project.id,
        userId: user.id,
        codeMapId: firstRow.codeMapId,
        repositoryUrl: REPOSITORY,
        commit: COMMIT,
        providerKind: PROVIDER.kind,
        providerModel: PROVIDER.model,
        capUsd: 1,
        capTokens: null,
        spentUsd: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        calls: 0,
        sandboxId: null,
        sandboxUsedAt: null,
        endedAt: null,
      }),
    )
  })

  test('a cap below one call is refused, and the estimate says so', async ({ client, assert }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    const expensive = { kind: 'anthropic', model: 'an-unlisted-model' }
    const bound = callBoundUsd(expensive.kind, expensive.model) ?? 0
    assert.isAbove(bound, REQUIREMENT_REVIEW_CAP.minUsd)
    const refused = await open(client, user, project.id, {
      provider: expensive,
      capUsd: REQUIREMENT_REVIEW_CAP.minUsd,
    })
    refused.assertStatus(422)
    assert.equal(codeOf(refused), 'cap_below_call')
    const estimate = await client
      .get(`/projects/${project.id}/requirement-reviews/estimate`)
      .qs(expensive)
      .headers(json)
      .loginAs(user)
    estimate.assertStatus(200)
    assert.equal((estimate.body() as RequirementReviewEstimateOutput).minCapUsd, bound)
  })

  test('the estimate counts the requirements a verdict can read, and what a cap allows', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    const readable = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const folder = await linkedRequirement(client, user, project.id, TARGETS.folder)
    const priced = await client
      .get(`/projects/${project.id}/requirement-reviews/estimate`)
      .qs({ ...PROVIDER, capUsd: 1 })
      .headers(json)
      .loginAs(user)
    priced.assertStatus(200)
    const body = priced.body() as RequirementReviewEstimateOutput
    const bound = callBoundUsd(PROVIDER.kind, PROVIDER.model) ?? 0
    assert.deepEqual(body.requirementIds, [readable])
    assert.deepEqual(body.unreadableRequirementIds, [folder])
    assert.isTrue(body.priced)
    assert.equal(body.perCall.usd, bound)
    assert.equal(body.capUsd, 1)
    assert.equal(body.requirementsAllowed, Math.floor(1 / bound))
    assert.equal(body.defaultCapUsd, REQUIREMENT_REVIEW_CAP.defaultUsd)
    assert.equal(body.minCapUsd, REQUIREMENT_REVIEW_CAP.minUsd)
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

  test('the sweep: idle sessions, kills E2B did not answer, and sandboxes no row records', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    // A kill E2B does not answer: the row keeps the sandbox for the sweep.
    sandboxes.killFails = true
    ;(await client.delete(`/requirement-reviews/${review.id}`).loginAs(user)).assertStatus(204)
    let row = await RequirementReview.findOrFail(review.id)
    assert.isNotNull(row.endedAt)
    assert.equal(row.sandboxId, 'sbx-source')

    sandboxes.killFails = false
    sandboxes.listed = [
      { sandboxId: 'sbx-orphan', metadata: reviewSandboxMetadata() },
      // Another deployment's review sandbox on the same E2B team: never this sweep's.
      {
        sandboxId: 'sbx-other-instance',
        metadata: { ...REQUIREMENT_REVIEW_SANDBOX_METADATA, instance: 'another' },
      },
    ]
    const job = new PruneRequirementReviewSandboxesJob()
    ;(job as unknown as { logger: { info: () => void } }).logger = { info: () => {} }
    await job.process()
    row = await RequirementReview.findOrFail(review.id)
    assert.isNull(row.sandboxId)
    assert.includeMembers(sandboxes.killedIds, ['sbx-source', 'sbx-orphan'])
    assert.notInclude(sandboxes.killedIds, 'sbx-other-instance')
    assert.match(reviewSandboxMetadata().instance ?? '', /^[0-9a-f]{12}$/)
  })

  test('a running run’s session older than maxAgeMs keeps its sandbox', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    const run = await runningRun(user.id, project.id)
    await RequirementReview.query()
      .where('id', review.id)
      .update({
        aiRunId: run.id,
        createdAt: DateTime.now()
          .minus({ milliseconds: REQUIREMENT_REVIEW_LIMITS.maxAgeMs + 1000 })
          .toJSDate(),
      })
    await sweep()
    assert.notInclude(sandboxes.killedIds, 'sbx-source')
    assert.equal((await RequirementReview.findOrFail(review.id)).sandboxId, 'sbx-source')
    assert.equal((await AiRun.findOrFail(run.id)).status, AiRunStatus.Running)
  })

  test('a run past the hard limit is ended interrupted and its sandbox killed', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    const run = await runningRun(user.id, project.id)
    await RequirementReview.query().where('id', review.id).update({ aiRunId: run.id })
    await AiRun.query()
      .where('id', run.id)
      .update({
        createdAt: DateTime.now()
          .minus({ milliseconds: AI_RUN_LIMITS.hardLimitMs + 1000 })
          .toJSDate(),
      })
    await sweep()
    const ended = await AiRun.findOrFail(run.id)
    assert.equal(ended.status, AiRunStatus.Failed)
    assert.equal(ended.outcome, AiRunOutcome.Interrupted)
    assert.include(sandboxes.killedIds, 'sbx-source')
    assert.isNull((await RequirementReview.findOrFail(review.id)).sandboxId)
  })

  test('deleting the project or the account kills the sessions’ sandboxes', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    await openReview(client, user, project.id)
    ;(await client.delete(`/projects/${project.id}`).headers(json).loginAs(user)).assertStatus(204)
    assert.include(sandboxes.killedIds, 'sbx-source')

    const other = await owner(client)
    await openReview(client, other.user, other.project.id)
    const held = (await RequirementReview.query().where('userId', other.user.id).firstOrFail())
      .sandboxId as string
    ;(
      await client.delete('/account').headers(json).loginAs(other.user).json({ password: PASSWORD })
    ).assertStatus(204)
    assert.include(sandboxes.killedIds, held)
  })

  test('each flag off answers 404 on every route; another account, flags on, reads 404', async ({
    client,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const review = await openReview(client, user, project.id)
    ;(await judge(client, user, review.id, requirementId)).assertStatus(200)
    const [verdict] = await verdicts(client, user, project.id)
    const stranger = await account(`stranger-${unique()}@example.com`)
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
    for (const request of routes(stranger)) (await request).assertStatus(404)

    for (const flag of FLAGS) {
      await updateFlag(flag, OFF, user)
      for (const request of routes(user)) (await request).assertStatus(404)
      await updateFlag(flag, ON, user)
    }
  })

  test('an account opens at most so many sessions a minute', async ({ client, assert }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    for (let i = 0; i < REQUIREMENT_REVIEW_LIMITS.opensPerMinute; i += 1) {
      ;(await open(client, user, project.id)).assertStatus(201)
    }
    const throttled = await open(client, user, project.id)
    throttled.assertStatus(429)
    assert.equal(
      (await RequirementReview.query().where('projectId', project.id).whereNull('endedAt')).length,
      1,
    )
  })

  test('an account holds at most so many sessions with a live sandbox', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const reviews = [await openReview(client, user, project.id)]
    for (let i = 1; i < REQUIREMENT_REVIEW_LIMITS.sandboxesPerAccount; i += 1) {
      const other = await Project.create({ userId: user.id, name: `P${i}`, description: null })
      await upload(client, user, other.id, changedMap(COMMIT))
      reviews.push(await openReview(client, user, other.id))
    }
    // A new session of a project that has one ends it: it does not count against the cap.
    ;(await open(client, user, project.id)).assertStatus(201)
    const fourth = await Project.create({ userId: user.id, name: 'Fourth', description: null })
    await upload(client, user, fourth.id, changedMap(COMMIT))
    const created = sandboxes.created.length
    const refused = await open(client, user, fourth.id)
    refused.assertStatus(409)
    assert.equal(codeOf(refused), 'too_many_reviews')
    assert.equal(sandboxes.created.length, created, 'no sandbox started')
    // Once one is idle past `idleMs`, it no longer counts.
    await RequirementReview.query()
      .where('id', reviews[1]?.id ?? 0)
      .update({
        sandboxUsedAt: DateTime.now()
          .minus({ milliseconds: REQUIREMENT_REVIEW_LIMITS.idleMs + 1000 })
          .toJSDate(),
      })
    ;(await open(client, user, fourth.id)).assertStatus(201)
  })

  test('a sandbox E2B killed when it refused the delay is forgotten at once', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const review = await openReview(client, user, project.id)
    sandboxes.restRefused = true
    ;(await judge(client, user, review.id, requirementId)).assertStatus(200)
    assert.isNull((await RequirementReview.findOrFail(review.id)).sandboxId)
    assert.include(sandboxes.killedIds, 'sbx-source')
  })

  test('the owner resolves a verdict', async ({ client, assert }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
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
