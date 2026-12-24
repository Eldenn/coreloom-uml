import { readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { Logger } from '@adonisjs/core/logger'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import drive from '@adonisjs/drive/services/main'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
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
import { finishRun, requestCancel } from '#app/ai-runs/services/ai-runs'
import type { AiRunOutput, AiRunsOutput } from '#app/ai-runs/validators/ai-runs-output'
import RepositorySandbox from '#app/assistant/services/repository-sandbox'
import CodeMap from '#app/code-maps/models/code-map'
import type { CodeMapOutput } from '#app/code-maps/validators/code-maps-output'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import JudgeRequirementsJob from '#app/jobs/judge-requirements_job'
import ProposeCodeRulesJob from '#app/jobs/propose-code-rules_job'
import PruneRequirementReviewSandboxesJob from '#app/jobs/prune-requirement-review-sandboxes_job'
import LanguageModels from '#app/llm/services/language-models'
import Project from '#app/projects/models/project'
import {
  REQUIREMENT_REVIEW_CAP,
  REQUIREMENT_REVIEW_LIMITS,
  REQUIREMENT_REVIEW_SANDBOX_METADATA,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementCodeLink from '#app/requirement-verdicts/models/requirement-code-link'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import RequirementVerdict from '#app/requirement-verdicts/models/requirement-verdict'
import { judgeInReview } from '#app/requirement-verdicts/services/judge-in-review'
import {
  linkByHand,
  storeProposedLinks,
} from '#app/requirement-verdicts/services/requirement-code-links'
import { editRequirement } from '#app/requirement-verdicts/services/requirement-edits'
import {
  acquireOpening,
  acquireReview,
  releaseOpening,
  releaseReview,
} from '#app/requirement-verdicts/services/requirement-review-lock'
import { reviewSandboxMetadata } from '#app/requirement-verdicts/services/requirement-review-session'
import { endReview } from '#app/requirement-verdicts/services/requirement-reviews'
import {
  lockProjectVerdicts,
  storeVerdict,
} from '#app/requirement-verdicts/services/requirement-verdicts'
import {
  callBoundUsd,
  runCapUsd,
  VERDICT_CALL,
} from '#app/requirement-verdicts/services/review-cost'
import { reserveCall } from '#app/requirement-verdicts/services/review-spend'
import type {
  RequirementReviewEstimateOutput,
  RequirementVerdictsOutput,
} from '#app/requirement-verdicts/validators/requirement-reviews-output'
import Requirement from '#app/requirements/models/requirement'
import User from '#app/users/models/user'
import { type FakeSourceSandboxes, useFakeSourceSandbox } from '#tests/helpers/fake-source-sandbox'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { captureLogs } from '#tests/helpers/leaks'
import { saveTestLlmKey } from '#tests/helpers/llm-key'
import { committedProject, whileLocked } from '#tests/helpers/project-lock'
import { openSession, tryOpenSession } from '#tests/helpers/requirement-reviews'
import { stubDispatch } from '#tests/helpers/webhooks'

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
function echoingModel({
  usage = USAGE,
  onCall,
}: {
  usage?: typeof USAGE
  onCall?: () => Promise<void>
} = {}) {
  const calls: string[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      calls.push(JSON.stringify(options.prompt))
      await onCall?.()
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
        usage,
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

function start(
  client: Client,
  user: User,
  projectId: number,
  body: {
    requirementIds?: number[]
    capUsd?: number
    provider?: object
    scope?: string
  } = {},
) {
  return client
    .post(`/projects/${projectId}/verdict-runs`)
    .headers(json)
    .loginAs(user)
    .json({ provider: PROVIDER, locale: 'en', ...body })
}

/** Runs the job of a queued run in this process, logging through the application's logger. */
async function runJob(runId: number) {
  const job = new JudgeRequirementsJob()
  job.data = { runId }
  job.logger = logger as unknown as Logger
  await job.process()
}

/** Starts a run through the route, runs its job, and answers the run as it ended. */
async function run(
  client: Client,
  user: User,
  projectId: number,
  body: { requirementIds?: number[]; capUsd?: number } = {},
) {
  const started = await start(client, user, projectId, body)
  started.assertStatus(201)
  const { id } = started.body() as AiRunOutput
  await runJob(id)
  return AiRun.findOrFail(id)
}

/** The review session a run opened. */
const reviewOf = (runId: number) => RequirementReview.query().where('aiRunId', runId).firstOrFail()

/** One verdict in a session opened for no run, as the job asks for one. */
async function judgeIn(
  review: RequirementReview,
  user: User,
  requirementId: number,
  provider: { kind: string; model: string } = PROVIDER,
) {
  return judgeInReview({
    review,
    requirement: await Requirement.findOrFail(requirementId),
    provider,
    locale: 'en',
    user,
    startedAt: performance.now(),
  })
}

const refusalOf = (outcome: Awaited<ReturnType<typeof judgeIn>>) =>
  outcome.kind === 'refused' ? outcome.refusal : outcome.kind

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

const ago = (ms: number) => DateTime.now().minus({ milliseconds: ms }).toJSDate()

async function sweep() {
  const job = new PruneRequirementReviewSandboxesJob()
  ;(job as unknown as { logger: { info: () => void } }).logger = { info: () => {} }
  await job.process()
}

async function verdicts(client: Client, user: User, projectId: number) {
  const response = await client
    .get(`/projects/${projectId}/requirement-verdicts`)
    .headers(json)
    .loginAs(user)
  response.assertStatus(200)
  return (response.body() as RequirementVerdictsOutput).verdicts
}

const verdictOf = (requirementId: number) =>
  RequirementVerdict.query().where('requirementId', requirementId).firstOrFail()

async function edit(client: Client, user: User, requirementId: number, fields: object) {
  const response = await client
    .patch(`/requirements/${requirementId}`)
    .headers(json)
    .loginAs(user)
    .json(fields)
  response.assertStatus(200)
}

/** What the estimate says a run with the default scope judges. */
async function pendingOf(client: Client, user: User, projectId: number) {
  const response = await client
    .get(`/projects/${projectId}/requirement-reviews/estimate`)
    .qs(PROVIDER)
    .headers(json)
    .loginAs(user)
  response.assertStatus(200)
  const { requirementIds, upToDate } = response.body() as RequirementReviewEstimateOutput
  return { requirementIds, upToDate }
}

const codeOf = (response: { body(): unknown }) =>
  (response.body() as { error: { code: string } }).error.code

test.group('Requirement verdicts', (group) => {
  let queued: ReturnType<typeof stubDispatch>
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    queued = stubDispatch(JudgeRequirementsJob)
    return () => {
      queued.restore()
      drive.restore()
    }
  })
  group.each.teardown(() => {
    app.container.restore(LanguageModels)
    app.container.restore(RepositorySandbox)
  })

  test('a verdict run judges each requirement and stores its verdict', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const entity = await linkedRequirement(client, user, project.id, TARGETS.entity.key)

    const logs = captureLogs()
    let started: Awaited<ReturnType<typeof start>>
    try {
      started = await start(client, user, project.id, { requirementIds: [requirementId, entity] })
      started.assertStatus(201)
      await runJob((started.body() as AiRunOutput).id)
    } finally {
      logs.restore()
    }
    const answer = started.body() as AiRunOutput
    assert.equal(answer.kind, AiRunKind.RequirementVerdicts)
    assert.equal(answer.status, 'queued')
    assert.deepEqual(answer.params, { requirementIds: [requirementId, entity], locale: 'en' })
    // The job's data hold the run's id and nothing else.
    assert.deepEqual(queued.sent, [{ runId: answer.id }])

    const ended = await AiRun.findOrFail(answer.id)
    assert.equal(ended.status, 'done')
    assert.isNull(ended.outcome)
    assert.equal(ended.progressTotal, 2)
    assert.equal(ended.progressDone, 2)

    assert.deepEqual(sandboxes.created, [
      {
        timeoutMs: REQUIREMENT_REVIEW_LIMITS.idleMs,
        onTimeout: 'kill',
        metadata: reviewSandboxMetadata(),
      },
    ])
    // One clone; cut off right after it, and again on resume before any read; killed, not
    // paused, should E2B refuse the next delay.
    assert.lengthOf(sandboxes.fetches, 1)
    assert.equal(sandboxes.fetches[0]?.REPO_COMMIT, COMMIT)
    assert.deepEqual(sandboxes.events.slice(0, 6), [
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
    // The session is the run's, ended with it, its sandbox killed.
    const review = await reviewOf(answer.id)
    assert.equal(review.capUsd, REQUIREMENT_REVIEW_CAP.defaultUsd)
    assert.isNotNull(review.endedAt)
    assert.isNull(review.sandboxId)
    assert.deepEqual(sandboxes.killedIds, ['sbx-source'])

    assert.equal(calls.length, 2)
    assert.include(calls[0], SENTINEL, 'the model read the source')
    const stored = await verdicts(client, user, project.id)
    assert.deepEqual(
      stored.map((verdict) => verdict.requirementId),
      [requirementId, entity],
    )
    const [verdict] = stored
    assert.equal(verdict?.verdict, 'partial')
    assert.equal(verdict?.reviewId, review.id)
    // The evidence naming lines or a path that were not sent is dropped.
    assert.deepEqual(verdict?.evidence, [
      {
        path: TARGETS.process.path,
        fromLine: 6,
        toLine: 8,
        url: `${REPOSITORY}/blob/${COMMIT}/${TARGETS.process.path}#L6-L8`,
      },
    ])
    assert.equal(verdict?.comment, 'The handler checks the account first.')
    assert.deepEqual(verdict?.missing, ['No audit trail of deletions.'])
    assert.isFalse(verdict?.stale)
    // The reservations were settled: what was measured, priced.
    assert.equal(review.calls, 2)
    assert.equal(review.inputTokens, 2000)
    assert.equal(review.outputTokens, 200)
    assert.isAbove(review.spentUsd, 0)
    assert.isBelow(review.spentUsd, 2 * (callBoundUsd(PROVIDER.kind, PROVIDER.model) ?? 0))

    // The owner reads what the run spent from the run itself.
    const listed = await client
      .get(`/projects/${project.id}/ai-runs`)
      .qs({ kind: AiRunKind.RequirementVerdicts })
      .headers(json)
      .loginAs(user)
    listed.assertStatus(200)
    const [answered] = (listed.body() as AiRunsOutput).data
    assert.equal(answered?.id, answer.id)
    assert.equal(answered?.capUsd, REQUIREMENT_REVIEW_CAP.defaultUsd)
    assert.isNull(answered?.capTokens)
    assert.isAbove(answered?.spentUsd ?? 0, 0)
    assert.deepEqual(answered?.tokens, { input: 2000, cachedInput: 0, cacheWrite: 0, output: 200 })
    // Queued, it had no session yet.
    assert.isNull(answer.spentUsd)
    assert.isNull(answer.tokens)

    for (const table of [
      'requirement_code_links',
      'requirement_reviews',
      'requirement_verdicts',
      'ai_runs',
    ]) {
      const rows = await db.from(table).select('*')
      assert.isAbove(rows.length, 0, table)
      assert.notInclude(JSON.stringify(rows), SENTINEL, table)
      assert.notInclude(JSON.stringify(rows), 'compute7(input)', table)
    }
    const logged = logs.lines.join('\n')
    assert.include(logged, 'requirement verdict')
    assert.include(logged, 'requirement verdicts run')
    assert.notInclude(logged, SENTINEL)
    assert.notInclude(logged, TARGETS.process.path)
    assert.notInclude(logged, TARGETS.process.key)
  })

  test('without ids a run judges the requirements the estimate counts', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const readable = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    await linkedRequirement(client, user, project.id, TARGETS.folder)
    const ended = await run(client, user, project.id)
    assert.deepEqual(ended.params, { requirementIds: [readable], locale: 'en' })
    assert.equal(ended.status, 'done')
    assert.equal(ended.progressDone, 1)
    assert.equal(calls.length, 1)
  })

  test('without ids a run leaves out the requirements whose verdict is current, unless asked for all', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const current = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const stale = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const never = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    await run(client, user, project.id, { requirementIds: [current, stale] })
    await RequirementVerdict.query().where('requirementId', stale).update({ staleAt: new Date() })
    const estimate = async (query: { scope?: string } = {}) => {
      const response = await client
        .get(`/projects/${project.id}/requirement-reviews/estimate`)
        .qs({ ...PROVIDER, ...query })
        .headers(json)
        .loginAs(user)
      response.assertStatus(200)
      const { requirementIds, upToDate, totalTokens, perCall } =
        response.body() as RequirementReviewEstimateOutput
      assert.equal(
        totalTokens,
        requirementIds.length * (perCall.inputTokens + perCall.outputTokens),
      )
      return { requirementIds, upToDate }
    }

    assert.deepEqual(await estimate(), { requirementIds: [stale, never], upToDate: 1 })
    assert.deepEqual(await estimate({ scope: 'pending' }), await estimate())
    assert.deepEqual(await estimate({ scope: 'all' }), {
      requirementIds: [current, stale, never],
      upToDate: 0,
    })
    const unknown = await start(client, user, project.id, { scope: 'some' })
    unknown.assertStatus(422)

    const pending = await run(client, user, project.id)
    assert.deepEqual(pending.params, { requirementIds: [stale, never], locale: 'en' })
    assert.equal(pending.progressDone, 2)

    // Every verdict is current now: nothing is left by default, everything with `all`.
    assert.deepEqual(await estimate(), { requirementIds: [], upToDate: 3 })
    const nothing = await start(client, user, project.id)
    nothing.assertStatus(409)
    assert.equal(codeOf(nothing), 'nothing_to_judge')
    const named = await start(client, user, project.id, {
      requirementIds: [current],
      scope: 'pending',
    })
    named.assertStatus(201)
    const { id, params } = await AiRun.findOrFail((named.body() as AiRunOutput).id)
    assert.deepEqual(params, { requirementIds: [current], locale: 'en' })
    await runJob(id)
    const all = await start(client, user, project.id, { scope: 'all' })
    all.assertStatus(201)
    assert.deepEqual((await AiRun.findOrFail((all.body() as AiRunOutput).id)).params, {
      requirementIds: [current, stale, never],
      locale: 'en',
    })
  })

  test('ids that are not the project’s are refused, and so is a run with nothing to judge', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const other = await Project.create({ userId: user.id, name: 'Other', description: null })
    await upload(client, user, other.id, changedMap(COMMIT))
    const foreign = await linkedRequirement(client, user, other.id, TARGETS.process.key)
    const stranger = await start(client, user, project.id, { requirementIds: [foreign] })
    stranger.assertStatus(422)
    ;(await start(client, user, project.id, { requirementIds: [foreign, foreign] })).assertStatus(
      422,
    )
    const tooMany = await start(client, user, project.id, {
      requirementIds: Array.from(
        { length: REQUIREMENT_REVIEW_LIMITS.requirementsPerReview + 1 },
        (_, i) => i + 1,
      ),
    })
    tooMany.assertStatus(422)

    // No requirement of the project is linked to a file: nothing to judge.
    const nothing = await start(client, user, project.id)
    nothing.assertStatus(409)
    assert.equal(codeOf(nothing), 'nothing_to_judge')
    const empty = await start(client, user, project.id, { requirementIds: [] })
    empty.assertStatus(409)
    assert.equal(codeOf(empty), 'nothing_to_judge')

    const bare = await Project.create({ userId: user.id, name: 'Bare', description: null })
    const noMap = await start(client, user, bare.id)
    noMap.assertStatus(409)
    assert.equal(codeOf(noMap), 'no_map')

    assert.deepEqual(queued.sent, [])
    assert.isNull(await AiRun.query().where('userId', user.id).first())
    assert.lengthOf(sandboxes.created, 0)
  })

  test('cancel stops before the next requirement', async ({ client, assert }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const first = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const second = await linkedRequirement(client, user, project.id, TARGETS.entity.key)
    const { model, calls } = echoingModel({
      onCall: async () => {
        const active = await AiRun.query().where('projectId', project.id).firstOrFail()
        await requestCancel(active)
      },
    })
    useModel(model)
    const ended = await run(client, user, project.id, { requirementIds: [first, second] })
    assert.equal(ended.status, 'cancelled')
    assert.isNull(ended.outcome)
    assert.equal(calls.length, 1, 'the second requirement never started')
    assert.equal(ended.progressDone, 1)
    assert.equal(ended.progressTotal, 2)
    // What the call under way judged is kept.
    assert.deepEqual(
      (await verdicts(client, user, project.id)).map((verdict) => verdict.requirementId),
      [first],
    )
    assert.deepEqual(sandboxes.killedIds, ['sbx-source'])
    assert.isNotNull((await reviewOf(ended.id)).endedAt)
  })

  test('a run cancelled before its job starts opens no sandbox', async ({ client, assert }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const started = await start(client, user, project.id)
    started.assertStatus(201)
    const { id } = started.body() as AiRunOutput
    await requestCancel(await AiRun.findOrFail(id))
    await runJob(id)
    assert.equal((await AiRun.findOrFail(id)).status, 'cancelled')
    assert.lengthOf(sandboxes.created, 0)
    assert.equal(calls.length, 0)
    // An ended run is left as it ended: its job run again does nothing.
    await runJob(id)
    assert.lengthOf(sandboxes.created, 0)
  })

  test('a run and a rules run cannot run at once in a project', async ({ client, assert }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    await updateFlag(FeatureFlagKey.CodeGraph, ON, user)
    await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const rules = stubDispatch(ProposeCodeRulesJob)
    const startRules = () =>
      client
        .post(`/projects/${project.id}/code-rule-runs`)
        .headers(json)
        .loginAs(user)
        .json({ moduleKeys: [TARGETS.folder], provider: PROVIDER })
    try {
      const first = await start(client, user, project.id)
      first.assertStatus(201)
      const refusedRules = await startRules()
      refusedRules.assertStatus(409)
      assert.equal(codeOf(refusedRules), 'run_in_progress')
      const again = await start(client, user, project.id)
      again.assertStatus(409)
      assert.equal(codeOf(again), 'run_in_progress')
      assert.deepEqual(rules.sent, [])
      assert.lengthOf(queued.sent, 1)

      // Once it ended, the other kind may start, and then holds the project in its turn.
      await runJob((first.body() as AiRunOutput).id)
      ;(await startRules()).assertStatus(201)
      const refused = await start(client, user, project.id, { scope: 'all' })
      refused.assertStatus(409)
      assert.equal(codeOf(refused), 'run_in_progress')
      assert.lengthOf(queued.sent, 1)
    } finally {
      rules.restore()
    }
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
    await run(client, user, project.id, { requirementIds: [processed, entity] })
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

  test('staleness: a new statement or measure makes the verdict stale, nothing else of the requirement does', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const restated = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const measured = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const same = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    await run(client, user, project.id)
    assert.deepEqual(await pendingOf(client, user, project.id), {
      requirementIds: [],
      upToDate: 3,
    })

    const { statement } = await Requirement.findOrFail(same)
    // The text as stored once trimmed, an empty measure stored as none.
    await edit(client, user, same, { statement: `  ${statement} `, measure: '' })
    await edit(client, user, same, { category: 'security', priority: 'should' })
    assert.isNull((await verdictOf(same)).staleAt)

    await edit(client, user, restated, { statement: 'Only the owner deletes a project.' })
    await edit(client, user, measured, { measure: 'p95 under 300 ms' })
    assert.isNull((await verdictOf(same)).staleAt)
    assert.deepEqual(await pendingOf(client, user, project.id), {
      requirementIds: [restated, measured],
      upToDate: 1,
    })

    // Changed again: it is stale since the first change.
    const since = DateTime.now().minus({ hours: 1 }).startOf('second')
    await RequirementVerdict.query()
      .where('requirementId', restated)
      .update({ staleAt: since.toJSDate() })
    await edit(client, user, restated, { statement: 'Only an admin deletes a project.' })
    assert.equal((await verdictOf(restated)).staleAt?.toMillis(), since.toMillis())

    const again = await run(client, user, project.id)
    assert.deepEqual(again.params, { requirementIds: [restated, measured], locale: 'en' })
    assert.include(calls[3], 'Only an admin deletes a project.')
    assert.isNull((await verdictOf(restated)).staleAt)
    assert.isNull((await verdictOf(measured)).staleAt)
  })

  test('staleness: a change of the confirmed links makes the verdict stale, a proposed link does not', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    await run(client, user, project.id)
    const requirement = await Requirement.findOrFail(requirementId)
    const link = (codeKey: string) =>
      client
        .post(`/requirements/${requirementId}/code-links`)
        .headers(json)
        .loginAs(user)
        .json({ codeKey })
    const linkId = async (codeKey: string) =>
      (await RequirementCodeLink.query().where({ requirementId, codeKey }).firstOrFail()).id
    const decide = async (codeKey: string, state: string) =>
      (
        await client
          .patch(`/requirement-code-links/${await linkId(codeKey)}`)
          .headers(json)
          .loginAs(user)
          .json({ state })
      ).assertStatus(200)
    const remove = async (codeKey: string) =>
      (
        await client
          .delete(`/requirement-code-links/${await linkId(codeKey)}`)
          .headers(json)
          .loginAs(user)
      ).assertStatus(204)
    /** Whether the last change made the verdict stale; current again after. */
    const wentStale = async () => {
      const stale = (await verdictOf(requirementId)).staleAt !== null
      await RequirementVerdict.query().where({ requirementId }).update({ staleAt: null })
      return stale
    }
    const propose = () =>
      storeProposedLinks(requirement, [TARGETS.entity.key], { commit: COMMIT, provider: PROVIDER })

    // Proposed, refused, removed, or confirmed twice: the confirmed links stay the same.
    assert.equal(await propose(), 1)
    assert.isFalse(await wentStale())
    await decide(TARGETS.entity.key, 'dismissed')
    assert.isFalse(await wentStale())
    await remove(TARGETS.entity.key)
    assert.isFalse(await wentStale())
    await decide(TARGETS.process.key, 'confirmed')
    ;(await link(TARGETS.process.key)).assertStatus(200)
    assert.isFalse(await wentStale())

    await propose()
    await decide(TARGETS.entity.key, 'confirmed')
    assert.isTrue(await wentStale())
    await decide(TARGETS.entity.key, 'dismissed')
    assert.isTrue(await wentStale())
    ;(await link(TARGETS.entity.key)).assertStatus(200)
    assert.isTrue(await wentStale())
    await remove(TARGETS.entity.key)
    assert.isTrue(await wentStale())
    ;(await link(TARGETS.entity.key)).assertStatus(201)
    assert.isTrue(await wentStale())
  })

  test('a requirement or its confirmed links changed while the model judges it ends with a stale verdict', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const requirement = await Requirement.findOrFail(requirementId)
    const staleAfter = async (onCall: () => Promise<void>) => {
      useModel(echoingModel({ onCall }).model)
      const ended = await run(client, user, project.id, { requirementIds: [requirementId] })
      assert.equal(ended.status, 'done')
      return (await verdictOf(requirementId)).staleAt !== null
    }

    assert.isTrue(await staleAfter(() => edit(client, user, requirementId, { statement: 'New.' })))
    assert.isTrue(await staleAfter(() => edit(client, user, requirementId, { measure: 'p95' })))
    assert.isFalse(
      await staleAfter(() => edit(client, user, requirementId, { priority: 'should' })),
    )
    assert.isFalse(
      await staleAfter(async () => {
        await storeProposedLinks(requirement, [TARGETS.entity.key], {
          commit: COMMIT,
          provider: PROVIDER,
        })
      }),
    )
    assert.isTrue(
      await staleAfter(async () => {
        const linked = await client
          .post(`/requirements/${requirementId}/code-links`)
          .headers(json)
          .loginAs(user)
          .json({ codeKey: TARGETS.entity.key })
        linked.assertStatus(200)
      }),
    )
  })

  test('staleness: a map of the same commit without hashes leaves the verdict current', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    assert.equal(
      (await run(client, user, project.id, { requirementIds: [requirementId] })).status,
      'done',
    )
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
    const review = await openSession(project, user, PROVIDER)
    // A newer map, of another commit, where only the entity's model changed.
    await upload(
      client,
      user,
      project.id,
      changedMap(OTHER_COMMIT, { rehash: [TARGETS.entity.model] }),
    )
    assert.equal((await judgeIn(review, user, processed)).kind, 'judged')
    assert.equal((await judgeIn(review, user, entity)).kind, 'judged')
    const staleOf = Object.fromEntries(
      (await verdicts(client, user, project.id)).map((v) => [v.requirementId, v.stale]),
    )
    assert.deepEqual(staleOf, { [processed]: false, [entity]: true })
  })

  test('the cap stops the run done with cap_reached, before any read or call', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    // One verdict that costs more than the whole cap.
    const { model, calls } = echoingModel({
      usage: {
        ...USAGE,
        inputTokens: { ...USAGE.inputTokens, total: 200_000_000, noCache: 200_000_000 },
      },
    })
    useModel(model)
    const { user, project } = await owner(client)
    const first = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const second = await linkedRequirement(client, user, project.id, TARGETS.entity.key)
    const ended = await run(client, user, project.id, {
      requirementIds: [first, second],
      capUsd: 1,
    })
    assert.equal(ended.status, 'done')
    assert.equal(ended.outcome, 'cap_reached')
    assert.equal(ended.capUsd, 1)
    assert.equal(ended.progressDone, 1)
    assert.equal(calls.length, 1, 'no second model call')
    assert.lengthOf(
      sandboxes.events.filter((event) => event === 'resume'),
      1,
      'nothing read for the second',
    )
    const review = await reviewOf(ended.id)
    assert.equal(review.capUsd, 1)
    assert.equal(review.calls, 1)
    assert.deepEqual(
      (await verdicts(client, user, project.id)).map((verdict) => verdict.requirementId),
      [first],
    )
    assert.deepEqual(sandboxes.killedIds, ['sbx-source'])
  })

  test('the cap: a call that still fits passes, the next one is refused', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const first = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const review = await openSession(project, user, PROVIDER, 1)
    // What was spent so far leaves exactly one call's bound under the cap.
    const bound = callBoundUsd(PROVIDER.kind, PROVIDER.model) ?? 0
    await RequirementReview.query()
      .where('id', review.id)
      .update({ spentUsd: Math.round((1 - bound) * 1e6) / 1e6 })
    assert.equal((await judgeIn(review, user, first)).kind, 'judged')
    assert.equal(refusalOf(await judgeIn(review, user, first)), 'cap_reached')
    assert.equal(calls.length, 1, 'no model call')
    const row = await RequirementReview.findOrFail(review.id)
    assert.equal(row.calls, 1)
    assert.isAtMost(row.spentUsd, 1)
  })

  test('the cap is reserved in the database: two calls at once cannot both pass it', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    const review = await openSession(project, user, PROVIDER, 1)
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

  test('failures count: a provider error, a timeout and an answer that is not the object end the run failed', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const second = await linkedRequirement(client, user, project.id, TARGETS.entity.key)
    const failedRun = async () => {
      const ended = await run(client, user, project.id, { requirementIds: [requirementId, second] })
      assert.equal(ended.status, 'failed')
      assert.equal(ended.outcome, 'provider_failed')
      assert.equal(ended.progressDone, 0)
      const row = await reviewOf(ended.id)
      assert.equal(row.calls, 1, 'the run stopped at the first failure')
      assert.isNotNull(row.endedAt)
      return row
    }

    useModel(failingModel(new Error('provider down')))
    const down = await failedRun()
    assert.isAbove(down.inputTokens, 0)
    assert.equal(down.outputTokens, REQUIREMENT_REVIEW_LIMITS.outputTokens)

    useModel(failingModel(Object.assign(new Error('slow'), { name: 'TimeoutError' })))
    const slow = await failedRun()
    assert.equal(slow.outputTokens, REQUIREMENT_REVIEW_LIMITS.outputTokens)

    useModel(invalidModel())
    const invalid = await failedRun()
    assert.equal(invalid.outputTokens, 100)
    assert.deepEqual(await verdicts(client, user, project.id), [])
    assert.lengthOf(sandboxes.killedIds, 3)
  })

  test('a requirement with no link or nothing to read is passed over, its reservation given back', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const folder = await linkedRequirement(client, user, project.id, TARGETS.folder)
    const readable = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const unlinked = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    await db.from('requirement_code_links').where('requirement_id', unlinked).delete()
    const deleted = await linkedRequirement(client, user, project.id, TARGETS.entity.key)
    const started = await start(client, user, project.id, {
      requirementIds: [folder, unlinked, deleted, readable],
    })
    started.assertStatus(201)
    const { id } = started.body() as AiRunOutput
    // Deleted between the start and the job: passed over too.
    await Requirement.query().where('id', deleted).delete()
    await runJob(id)
    const ended = await AiRun.findOrFail(id)
    assert.equal(ended.status, 'done')
    assert.isNull(ended.outcome)
    assert.equal(ended.progressDone, 4)
    assert.equal(calls.length, 1)
    const row = await reviewOf(id)
    assert.equal(row.calls, 1)
    assert.equal(row.inputTokens, 1000)
    assert.deepEqual(
      (await verdicts(client, user, project.id)).map((verdict) => verdict.requirementId),
      [readable],
    )
  })

  test('the provider must be the session’s, and an old session is refused', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const review = await openSession(project, user, PROVIDER)
    const other = await judgeIn(review, user, requirementId, {
      kind: 'mistral',
      model: 'mistral-large-latest',
    })
    assert.equal(refusalOf(other), 'provider_changed')

    await RequirementReview.query()
      .where('id', review.id)
      .update({
        createdAt: DateTime.now()
          .minus({ milliseconds: REQUIREMENT_REVIEW_LIMITS.maxAgeMs + 1000 })
          .toJSDate(),
      })
    await review.refresh()
    assert.equal(refusalOf(await judgeIn(review, user, requirementId)), 'expired')
    // The sweep kills an expired session's sandbox.
    await sweep()
    assert.include(sandboxes.killedIds, 'sbx-source')
  })

  test('a gone sandbox is opened again once and the requirement judged', async ({
    client,
    assert,
  }) => {
    // The first sandbox stops answering; the one opened in its place reads.
    const sandboxes: FakeSourceSandboxes = useFakeSourceSandbox((read) =>
      sandboxes.created.length === 1 ? 'gone' : sourceOf(read.path),
    )
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const ended = await run(client, user, project.id, { requirementIds: [requirementId] })
    assert.equal(ended.status, 'done')
    assert.lengthOf(sandboxes.created, 2)
    assert.lengthOf(sandboxes.fetches, 2)
    assert.equal(calls.length, 1)
    // The call that read nothing gave its reservation back.
    assert.equal((await reviewOf(ended.id)).calls, 1)
    assert.lengthOf(await verdicts(client, user, project.id), 1)
    assert.sameMembers(sandboxes.killedIds, ['sbx-source', 'sbx-source-2'])
  })

  test('a sandbox that stays gone ends the run failed, sandbox_unavailable', async ({
    client,
    assert,
  }) => {
    const sandboxes = useFakeSourceSandbox(() => 'gone')
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const first = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const second = await linkedRequirement(client, user, project.id, TARGETS.entity.key)
    const ended = await run(client, user, project.id, { requirementIds: [first, second] })
    assert.equal(ended.status, 'failed')
    assert.equal(ended.outcome, 'sandbox_unavailable')
    assert.equal(calls.length, 0)
    assert.lengthOf(sandboxes.created, 2, 'one new sandbox, no more')
    const review = await reviewOf(ended.id)
    assert.equal(review.calls, 0)
    assert.equal(review.spentUsd, 0)
    assert.isNotNull(review.endedAt)
  })

  test('a sandbox that cannot be opened ends the run failed; an error ends it failed, error', async ({
    client,
    assert,
  }) => {
    let broke = false
    const sandboxes = useFakeSourceSandbox((read) => {
      if (broke) throw new Error(`E2B said ${SENTINEL}`)
      return sourceOf(read.path)
    })
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    sandboxes.available = false
    const closed = await run(client, user, project.id, { requirementIds: [requirementId] })
    assert.equal(closed.status, 'failed')
    assert.equal(closed.outcome, 'sandbox_unavailable')

    sandboxes.available = true
    broke = true
    const logs = captureLogs()
    let broken: AiRun
    try {
      broken = await run(client, user, project.id, { requirementIds: [requirementId] })
    } finally {
      logs.restore()
    }
    assert.equal(broken.status, 'failed')
    assert.equal(broken.outcome, 'error')
    assert.notInclude(logs.lines.join('\n'), SENTINEL, 'logged by its error name only')
    assert.equal(calls.length, 0)
    // Whatever happened, the session is ended, its reservation given back and its sandbox killed.
    const review = await reviewOf(broken.id)
    assert.isNotNull(review.endedAt)
    assert.equal(review.calls, 0)
    assert.isFalse(sandboxes.isAlive('sbx-source'))
  })

  test('one at a time: a call per session, an opening per account', async ({ client, assert }) => {
    const sandboxes = useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const review = await openSession(project, user, PROVIDER)
    const slot = await acquireReview(review.id)
    try {
      assert.equal(refusalOf(await judgeIn(review, user, requirementId)), 'busy')
    } finally {
      if (slot) await releaseReview(review.id, slot)
    }
    // Another opening of the account runs: the run's session is not opened, and the run fails.
    const created = sandboxes.created.length
    const opening = await acquireOpening(user.id)
    let ended: AiRun
    try {
      ended = await run(client, user, project.id, { requirementIds: [requirementId] })
    } finally {
      if (opening) await releaseOpening(user.id, opening)
    }
    assert.equal(ended.status, 'failed')
    assert.equal(ended.outcome, 'busy')
    assert.equal(sandboxes.created.length, created, 'no sandbox started')
  })

  test('one open session per project: a new one ends the last, and the database holds it', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const first = await openSession(project, user, PROVIDER)
    const second = await openSession(project, user, PROVIDER)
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

  test('a cap below one call or a provider that cannot be used is refused before anything is queued', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const expensive = { kind: 'anthropic', model: 'an-unlisted-model' }
    const bound = callBoundUsd(expensive.kind, expensive.model) ?? 0
    assert.isAbove(bound, REQUIREMENT_REVIEW_CAP.minUsd)
    const refused = await start(client, user, project.id, {
      requirementIds: [requirementId],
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
    // The cap checked is the one the run takes: the default when none is asked, none in dollars
    // for a provider with no price table.
    assert.equal(runCapUsd(expensive.kind, expensive.model), REQUIREMENT_REVIEW_CAP.defaultUsd)
    assert.equal(runCapUsd(expensive.kind, expensive.model, 7), 7)
    assert.isUndefined(runCapUsd('ollama', 'llama3'))

    // No key saved for this kind.
    const unusable = await start(client, user, project.id, {
      requirementIds: [requirementId],
      provider: { kind: 'openai', model: 'gpt-5' },
    })
    assert.include([404, 422], unusable.status())
    assert.deepEqual(queued.sent, [])
    assert.isNull(await AiRun.query().where('projectId', project.id).first())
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
    const review = await openSession(project, user, PROVIDER)
    // A kill E2B does not answer: the row keeps the sandbox for the sweep.
    sandboxes.killFails = true
    await endReview(review)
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
    await sweep()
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
    const review = await openSession(project, user, PROVIDER)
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
    const review = await openSession(project, user, PROVIDER)
    const run = await runningRun(user.id, project.id)
    await RequirementReview.query().where('id', review.id).update({ aiRunId: run.id })
    await AiRun.query()
      .where('id', run.id)
      .update({ startedAt: ago(AI_RUN_LIMITS.hardLimitMs + AI_RUN_LIMITS.sweepMarginMs + 1000) })
    await sweep()
    const ended = await AiRun.findOrFail(run.id)
    assert.equal(ended.status, AiRunStatus.Failed)
    assert.equal(ended.outcome, AiRunOutcome.Interrupted)
    assert.include(sandboxes.killedIds, 'sbx-source')
    const session = await RequirementReview.findOrFail(review.id)
    assert.isNull(session.sandboxId)
    assert.isNotNull(session.endedAt)
  })

  test('a run that waited long in the queue and started 20 minutes ago is not interrupted', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const review = await openSession(project, user, PROVIDER)
    const run = await runningRun(user.id, project.id)
    await RequirementReview.query().where('id', review.id).update({ aiRunId: run.id })
    await AiRun.query()
      .where('id', run.id)
      .update({
        createdAt: ago(AI_RUN_LIMITS.hardLimitMs + 3_600_000),
        startedAt: ago(20 * 60_000),
      })
    await sweep()
    assert.equal((await AiRun.findOrFail(run.id)).status, AiRunStatus.Running)
    assert.notInclude(sandboxes.killedIds, 'sbx-source')
    assert.isNull((await RequirementReview.findOrFail(review.id)).endedAt)

    // One that never started is aged from when it was asked for.
    await AiRun.query().where('id', run.id).update({ status: AiRunStatus.Queued, startedAt: null })
    await sweep()
    const ended = await AiRun.findOrFail(run.id)
    assert.equal(ended.status, AiRunStatus.Failed)
    assert.equal(ended.outcome, AiRunOutcome.Interrupted)
  })

  test('a run’s session past the hard limit loses its sandbox while its run is still active', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const review = await openSession(project, user, PROVIDER)
    const run = await runningRun(user.id, project.id)
    // Past the limit, within the sweep's margin: the run is its job's to end.
    await AiRun.query()
      .where('id', run.id)
      .update({ startedAt: ago(AI_RUN_LIMITS.hardLimitMs + 2000) })
    await RequirementReview.query()
      .where('id', review.id)
      .update({ aiRunId: run.id, createdAt: ago(AI_RUN_LIMITS.hardLimitMs + 1000) })
    await sweep()
    assert.equal((await AiRun.findOrFail(run.id)).status, AiRunStatus.Running)
    assert.include(sandboxes.killedIds, 'sbx-source')
    assert.isNull((await RequirementReview.findOrFail(review.id)).sandboxId)
  })

  test('a dead worker’s run: silent for 15 minutes it is interrupted, asked to stop it is cancelled', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const review = await openSession(project, user, PROVIDER)
    const run = await runningRun(user.id, project.id)
    await RequirementReview.query().where('id', review.id).update({ aiRunId: run.id })

    // Its job wrote the row five minutes ago: alive.
    await AiRun.query()
      .where('id', run.id)
      .update({ updatedAt: ago(5 * 60_000) })
    await sweep()
    assert.equal((await AiRun.findOrFail(run.id)).status, AiRunStatus.Running)
    assert.notInclude(sandboxes.killedIds, 'sbx-source')

    await AiRun.query()
      .where('id', run.id)
      .update({ updatedAt: ago(AI_RUN_LIMITS.staleMs + 1000) })
    await sweep()
    const silent = await AiRun.findOrFail(run.id)
    assert.equal(silent.status, AiRunStatus.Failed)
    assert.equal(silent.outcome, AiRunOutcome.Interrupted)
    assert.isNotNull(silent.endedAt)
    const session = await RequirementReview.findOrFail(review.id)
    assert.isNotNull(session.endedAt)
    assert.isNull(session.sandboxId)
    assert.include(sandboxes.killedIds, 'sbx-source')

    // The owner pressed Stop and no job answered: cancelled, the project free again.
    const stopped = await runningRun(user.id, project.id)
    await AiRun.query()
      .where('id', stopped.id)
      .update({ cancelRequestedAt: ago(AI_RUN_LIMITS.staleMs + 1000) })
    const asked = await runningRun(user.id, (await owner(client)).project.id)
    await AiRun.query()
      .where('id', asked.id)
      .update({ cancelRequestedAt: ago(60_000) })
    await sweep()
    const cancelled = await AiRun.findOrFail(stopped.id)
    assert.equal(cancelled.status, AiRunStatus.Cancelled)
    assert.isNull(cancelled.outcome)
    assert.equal((await AiRun.findOrFail(asked.id)).status, AiRunStatus.Running)
  })

  test('flags turned off since the run was queued end it failed, with no sandbox', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const started = await start(client, user, project.id, { requirementIds: [requirementId] })
    started.assertStatus(201)
    const { id, capUsd } = started.body() as AiRunOutput
    assert.equal(capUsd, REQUIREMENT_REVIEW_CAP.defaultUsd, 'the default cap is the run’s')
    await updateFlag(FeatureFlagKey.RequirementVerdicts, OFF, user)
    await runJob(id)
    const ended = await AiRun.findOrFail(id)
    assert.equal(ended.status, AiRunStatus.Failed)
    assert.equal(ended.outcome, AiRunOutcome.Error)
    assert.lengthOf(sandboxes.created, 0)
  })

  test('deleting the project or the account kills the sessions’ sandboxes', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    await openSession(project, user, PROVIDER)
    ;(await client.delete(`/projects/${project.id}`).headers(json).loginAs(user)).assertStatus(204)
    assert.include(sandboxes.killedIds, 'sbx-source')

    const other = await owner(client)
    const held = (await openSession(other.project, other.user, PROVIDER)).sandboxId as string
    ;(
      await client.delete('/account').headers(json).loginAs(other.user).json({ password: PASSWORD })
    ).assertStatus(204)
    assert.include(sandboxes.killedIds, held)
  })

  test('each flag off answers 404 on every route; another account, flags on, reads 404', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    await run(client, user, project.id, { requirementIds: [requirementId] })
    const [verdict] = await verdicts(client, user, project.id)
    const stranger = await account(`stranger-${unique()}@example.com`)
    const routes = (who: User) => [
      client
        .get(`/projects/${project.id}/requirement-reviews/estimate`)
        .qs(PROVIDER)
        .headers(json)
        .loginAs(who),
      start(client, who, project.id, { requirementIds: [requirementId] }),
      client.get(`/projects/${project.id}/requirement-verdicts`).headers(json).loginAs(who),
      client
        .patch(`/requirement-verdicts/${verdict?.id}`)
        .headers(json)
        .loginAs(who)
        .json({ resolution: 'done' }),
    ]
    for (const request of routes(stranger)) (await request).assertStatus(404)

    for (const flag of FLAGS) {
      await updateFlag(flag, OFF, user)
      for (const request of routes(user)) (await request).assertStatus(404)
      await updateFlag(flag, ON, user)
    }
    assert.lengthOf(queued.sent, 1)
  })

  test('an account starts at most so many runs a minute', async ({ client, assert }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    for (let i = 0; i < REQUIREMENT_REVIEW_LIMITS.opensPerMinute; i += 1) {
      const started = await start(client, user, project.id, { requirementIds: [requirementId] })
      started.assertStatus(201)
      await finishRun((started.body() as AiRunOutput).id, AiRunStatus.Cancelled)
    }
    const throttled = await start(client, user, project.id, { requirementIds: [requirementId] })
    throttled.assertStatus(429)
    assert.lengthOf(queued.sent, REQUIREMENT_REVIEW_LIMITS.opensPerMinute)
  })

  test('an account holds at most so many sessions with a live sandbox', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const reviews = [await openSession(project, user, PROVIDER)]
    for (let i = 1; i < REQUIREMENT_REVIEW_LIMITS.sandboxesPerAccount; i += 1) {
      const other = await Project.create({ userId: user.id, name: `P${i}`, description: null })
      await upload(client, user, other.id, changedMap(COMMIT))
      reviews.push(await openSession(other, user, PROVIDER))
    }
    // A new session of a project that has one ends it: it does not count against the cap.
    await openSession(project, user, PROVIDER)
    const fourth = await Project.create({ userId: user.id, name: 'Fourth', description: null })
    await upload(client, user, fourth.id, changedMap(COMMIT))
    const requirementId = await linkedRequirement(client, user, fourth.id, TARGETS.process.key)
    const created = sandboxes.created.length
    assert.deepEqual(await tryOpenSession(fourth, user, PROVIDER), {
      refused: 'too_many_reviews',
    })
    // A run refused the same way ends failed, with the reason.
    const refused = await run(client, user, fourth.id, { requirementIds: [requirementId] })
    assert.equal(refused.status, 'failed')
    assert.equal(refused.outcome, 'too_many_reviews')
    assert.equal(sandboxes.created.length, created, 'no sandbox started')
    // Once one is idle past `idleMs`, it no longer counts.
    await RequirementReview.query()
      .where('id', reviews[1]?.id ?? 0)
      .update({
        sandboxUsedAt: DateTime.now()
          .minus({ milliseconds: REQUIREMENT_REVIEW_LIMITS.idleMs + 1000 })
          .toJSDate(),
      })
    assert.equal(
      (await run(client, user, fourth.id, { requirementIds: [requirementId] })).status,
      'done',
    )
  })

  test('a sandbox E2B killed when it refused the delay is forgotten at once', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    const review = await openSession(project, user, PROVIDER)
    sandboxes.restRefused = true
    assert.equal((await judgeIn(review, user, requirementId)).kind, 'judged')
    assert.isNull((await RequirementReview.findOrFail(review.id)).sandboxId)
    assert.include(sandboxes.killedIds, 'sbx-source')
  })

  test('the owner resolves a verdict', async ({ client, assert }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const requirementId = await linkedRequirement(client, user, project.id, TARGETS.process.key)
    await run(client, user, project.id, { requirementIds: [requirementId] })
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

test.group('Requirement verdicts - two writers at once', () => {
  /** A committed project with a ready map, a session on it, and a requirement as judged there. */
  async function judgedProject(remove: (cleanup: () => Promise<void>) => void) {
    const committed = await committedProject(`verdict-race-${unique()}@example.com`)
    remove(async () => {
      await committed.remove()
    })
    const { project } = committed
    const owned = { projectId: project.id, userId: project.userId }
    const codeMap = await CodeMap.create({
      ...owned,
      source: 'cli',
      repositoryUrl: REPOSITORY,
      commitSha: COMMIT,
      extractor: 'test',
      extractorVersion: '1',
      status: 'ready',
      nodeCount: 0,
      edgeCount: 0,
      storageKey: `code-maps/${unique()}`,
    })
    const review = await RequirementReview.create({
      ...owned,
      codeMapId: codeMap.id,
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
      calls: 1,
    })
    const requirement = await Requirement.create({
      ...owned,
      category: 'functional',
      priority: 'must',
      statement: 'Only the owner deletes a project.',
      measure: null,
    })
    const judged = {
      id: requirement.id,
      ...owned,
      statement: requirement.statement,
      measure: requirement.measure,
      confirmedKeys: [],
    }
    const result = {
      verdict: 'met' as const,
      comment: '',
      missing: [],
      evidence: [],
      usage: { input: 1, cachedInput: 0, cacheWrite: 0, output: 1 },
      dropped: { evidence: 0, sentences: 0 },
    }
    const store = () => storeVerdict(review, judged, result, [], { id: codeMap.id, map: null })
    const hold = (trx: TransactionClientContract) => lockProjectVerdicts(project.id, trx)
    return { requirement, store, hold }
  }

  test('a verdict stored beside an edit or a new link is stale, whichever is first', async ({
    assert,
    cleanup,
  }) => {
    const { requirement, store, hold } = await judgedProject(cleanup)
    await store()
    assert.isNull((await verdictOf(requirement.id)).staleAt, 'nothing changed yet')

    const restate = () => editRequirement(requirement, { statement: 'Anyone deletes a project.' })
    await whileLocked(hold, store, restate)
    assert.isNotNull((await verdictOf(requirement.id)).staleAt)

    await editRequirement(requirement, { statement: requirement.statement })
    await store()
    assert.isNull((await verdictOf(requirement.id)).staleAt)
    await whileLocked(hold, restate, store)
    assert.isNotNull((await verdictOf(requirement.id)).staleAt)

    await editRequirement(requirement, { statement: requirement.statement })
    await whileLocked(hold, store, () => linkByHand(requirement, 'app/shop.ts'))
    assert.isNotNull((await verdictOf(requirement.id)).staleAt)
  })
})
