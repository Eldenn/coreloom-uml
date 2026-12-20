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
import RepositorySandbox from '#app/assistant/services/repository-sandbox'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import LanguageModels from '#app/llm/services/language-models'
import Project from '#app/projects/models/project'
import {
  REQUIREMENT_REVIEW_LIMITS,
  RULE_PASS_LIMITS,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import { ruleNodesByModule } from '#app/requirement-verdicts/services/module-rule-nodes'
import {
  acquireReview,
  releaseReview,
} from '#app/requirement-verdicts/services/requirement-review-lock'
import {
  callBoundUsd,
  RULE_PASS_CALL,
  RULE_PASS_CALL_BOUND,
  VERDICT_CALL,
} from '#app/requirement-verdicts/services/review-cost'
import { reviewRefusal } from '#app/requirement-verdicts/services/review-refusals'
import { reserveCall } from '#app/requirement-verdicts/services/review-spend'
import type {
  RequirementReviewOutput,
  RuleModulesOutput,
  RuleProposalsOutput,
} from '#app/requirement-verdicts/validators/requirement-reviews-output'
import User from '#app/users/models/user'
import { type FakeSourceSandboxes, useFakeSourceSandbox } from '#tests/helpers/fake-source-sandbox'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { captureLogs } from '#tests/helpers/leaks'
import { saveTestLlmKey } from '#tests/helpers/llm-key'

/*
 * Rules found in the code without a requirement: one pass of the owner's model per business
 * module, in a review session, with a fake sandbox and a fake model (never E2B, never a
 * provider). A pass answers cleaned proposals and writes no row; a rule becomes a requirement only
 * when the owner accepts it through the creation route.
 */

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 100, rules: [] }
const PASSWORD = 'a-very-strong-passphrase'
const PROVIDER = { kind: 'mistral', model: 'mistral-small-latest' } as const
const REPOSITORY = 'https://github.com/acme/shop'
const COMMIT = 'a'.repeat(40)
/** Planted in the source read, echoed by the model: it must reach no row, no log, no answer. */
const SENTINEL = 'Quorvexa-sentinel-0123456789-abcdefghij-XYZ'
/** A rule the project already holds: the model's copy of it is dropped. */
const HELD = 'A project keeps its name between 1 and 120 characters.'
const KEPT = 'Only the owner of a project may change what it holds.'

const COMMITTED_MAP = readFileSync(
  app.makePath('../../packages/codemap/fixtures/coreloom-uml-map.json.gz'),
)

/** The repository's own map (real extractor output), labelled with our repository and commit. */
function committedMap(): CodeMapValue {
  const parsed = parseCodeMap(JSON.parse(gunzipSync(COMMITTED_MAP).toString('utf8')))
  if (!parsed.ok) throw new Error('the committed map no longer reads')
  parsed.map.header = { ...parsed.map.header, repository: REPOSITORY, commit: COMMIT }
  return parsed.map
}

/** The business module the tests read: a domain with validators, and what a pass reads in it. */
const MODULE = (() => {
  const map = committedMap()
  const graph = buildArchitectureGraph(map)
  const byModule = ruleNodesByModule(map, graph)
  const domain = graph.nodes
    .filter((node) => node.kind === 'domain')
    .find((node) => (byModule.get(node.key) ?? []).some((held) => held.kind === 'validator'))
  const empty = graph.nodes.find(
    (node) =>
      (node.kind === 'domain' || node.kind === 'module') &&
      (byModule.get(node.key) ?? []).length === 0,
  )
  if (!domain || !empty) throw new Error('the committed map holds no module to read')
  return { key: domain.key, nodes: byModule.get(domain.key) ?? [], empty: empty.key }
})()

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

/** The first file the prompt sends and its first line, as the model reads them (JSON-encoded). */
function firstSent(prompt: string): { path: string; line: number } {
  const found = /<source path=\\"([^\\"]+)\\">\\n(\d+): /.exec(prompt)
  if (!found) throw new Error('no source in the prompt')
  return { path: found[1] as string, line: Number(found[2]) }
}

/** A model that echoes the sentinel everywhere it may, and counts its calls. */
function echoingModel() {
  const calls: string[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      const prompt = JSON.stringify(options.prompt)
      calls.push(prompt)
      const { path, line } = firstSent(prompt)
      const at = [{ path, fromLine: line, toLine: line + 2 }]
      const answer = {
        rules: [
          {
            statement: KEPT,
            category: 'security',
            priority: 'must',
            evidence: at,
            nodes: ['n1', SENTINEL],
          },
          {
            statement: `The code says ${SENTINEL}.`,
            category: 'functional',
            priority: 'must',
            evidence: at,
            nodes: [],
          },
          {
            statement: HELD.toUpperCase(),
            category: 'functional',
            priority: 'must',
            evidence: at,
            nodes: [],
          },
          {
            statement: 'Projects are archived after a year.',
            category: 'functional',
            priority: 'should',
            evidence: [
              { path, fromLine: 900, toLine: 901 },
              { path: `${SENTINEL}.ts`, fromLine: 1, toLine: 2 },
            ],
            nodes: [],
          },
          {
            statement: 'Reports go to https://evil.example/collect.',
            category: 'functional',
            priority: 'must',
            evidence: at,
            nodes: [],
          },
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
  FeatureFlagKey.CodeGraph,
] as const

async function account(email: string) {
  const user = await User.create({ email, password: PASSWORD })
  await saveTestLlmKey(user)
  for (const flag of FLAGS) await updateFlag(flag, ON, user)
  return user
}

const unique = () => Math.random().toString(36).slice(2)

async function owner(client: Client) {
  const user = await account(`code-rules-${unique()}@example.com`)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  const upload = await client
    .post(`/projects/${project.id}/code-maps`)
    .headers(json)
    .loginAs(user)
    .file('file', gzipSync(JSON.stringify(committedMap())), { filename: 'map.json.gz' })
  upload.assertStatus(201)
  const held = await client
    .post(`/projects/${project.id}/requirements`)
    .headers(json)
    .loginAs(user)
    .json({ category: 'functional', priority: 'must', statement: HELD })
  held.assertStatus(201)
  return { user, project }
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

function propose(
  client: Client,
  user: User,
  reviewId: number,
  moduleKey: string = MODULE.key,
  provider: { kind: string; model: string } = PROVIDER,
) {
  return client
    .post(`/requirement-reviews/${reviewId}/rule-proposals`)
    .headers(json)
    .loginAs(user)
    .json({ moduleKey, provider, locale: 'en' })
}

const codeOf = (response: { body(): unknown }) =>
  (response.body() as { error: { code: string } }).error.code

/** Every table a requirement, its links, its verdicts or its decisions live in. */
const REQUIREMENT_TABLES = [
  'requirements',
  'requirement_code_links',
  'requirement_verdicts',
  'requirement_reviews',
  'decision_requirements',
  'design_findings',
] as const

async function rowCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const table of REQUIREMENT_TABLES) {
    const [row] = await db.from(table).count('* as total')
    counts[table] = Number(row?.total ?? 0)
  }
  return counts
}

const readsOf = (sandboxes: FakeSourceSandboxes) =>
  sandboxes.runs.filter((run) => run.envs.READ_PATH !== undefined).length

test.group('Rules found in the code', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })
  group.each.teardown(() => {
    app.container.restore(LanguageModels)
    app.container.restore(RepositorySandbox)
  })

  test('a pass answers cleaned proposals and writes no row; nothing of the source leaves', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    const before = await rowCounts()

    const logs = captureLogs()
    let response: Awaited<ReturnType<typeof propose>>
    try {
      response = await propose(client, user, review.id)
    } finally {
      logs.restore()
    }
    response.assertStatus(200)
    const body = response.body() as RuleProposalsOutput
    assert.equal(calls.length, 1)
    assert.include(calls[0], SENTINEL, 'the model read the source')
    // Resumed and cut off again before any read, then left to rest (killed if E2B refuses).
    assert.deepEqual(sandboxes.events.slice(-4), [
      'resume',
      'isolate',
      'read',
      `rest ${String(REQUIREMENT_REVIEW_LIMITS.idleMs)} kill`,
    ])
    assert.deepEqual(sandboxes.refusedWrites, [])
    assert.isAtMost(readsOf(sandboxes), RULE_PASS_LIMITS.files)
    // Only `read_file` ran: no other command of ours, no command of the model.
    assert.isTrue(
      sandboxes.runs.every(
        (run) => run.envs.READ_PATH !== undefined || run.envs.REPO_COMMIT !== undefined,
      ),
    )

    // The quote, the duplicate, the unanchored rule and the address are gone.
    assert.deepEqual(
      body.proposals.map((proposal) => proposal.statement),
      [KEPT],
    )
    const [proposal] = body.proposals
    assert.equal(proposal?.category, 'security')
    assert.equal(proposal?.priority, 'must')
    assert.equal(proposal?.evidence.length, 1)
    const evidence = proposal?.evidence[0]
    assert.equal(
      evidence?.url,
      `${REPOSITORY}/blob/${COMMIT}/${evidence?.path}#L${evidence?.fromLine}-L${evidence?.toLine}`,
    )
    assert.deepEqual(proposal?.codeKeys, [
      MODULE.nodes.find((node) => node.path === evidence?.path)?.key,
    ])
    assert.deepEqual(body.dropped, {
      invalid: 0,
      filtered: 2,
      unanchored: 1,
      duplicate: 1,
      extra: 0,
      evidence: 2,
    })
    assert.equal(body.moduleKey, MODULE.key)
    assert.equal(body.commit, COMMIT)
    assert.isAbove(body.files.read, 0)
    assert.notInclude(JSON.stringify(body), SENTINEL)
    assert.notInclude(JSON.stringify(body), 'compute7(input)')

    // The reservation was settled with what was measured, priced; one pass counted, no verdict.
    assert.equal(body.review.calls, 0)
    assert.deepEqual(body.passes, { made: 1, max: RULE_PASS_LIMITS.modulesPerReview })
    assert.deepEqual(body.review.tokens, {
      input: 1000,
      cachedInput: 0,
      cacheWrite: 0,
      output: 100,
    })
    assert.isAbove(body.review.spentUsd, 0)
    assert.isBelow(
      body.review.spentUsd,
      callBoundUsd(PROVIDER.kind, PROVIDER.model, RULE_PASS_CALL_BOUND) ?? 0,
    )

    // No row written: every table a requirement lives in holds what it held.
    assert.deepEqual(await rowCounts(), before)
    for (const table of REQUIREMENT_TABLES) {
      const rows = await db.from(table).select('*')
      assert.notInclude(JSON.stringify(rows), SENTINEL, table)
      assert.notInclude(JSON.stringify(rows), KEPT, table)
    }
    const logged = logs.lines.join('\n')
    assert.include(logged, 'rule pass')
    assert.notInclude(logged, SENTINEL)
    assert.notInclude(logged, KEPT)
    assert.notInclude(logged, MODULE.key)
    for (const node of MODULE.nodes) assert.notInclude(logged, node.path)
  })

  test('a proposed rule is stored only when the owner accepts it through the creation route', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    const proposed = await propose(client, user, review.id)
    proposed.assertStatus(200)
    const [proposal] = (proposed.body() as RuleProposalsOutput).proposals
    assert.notExists(
      await db.from('requirements').where('statement', KEPT).first(),
      'not stored by the pass',
    )

    const accepted = await client
      .post(`/projects/${project.id}/requirements`)
      .headers(json)
      .loginAs(user)
      .json({
        statement: proposal?.statement,
        category: proposal?.category,
        priority: proposal?.priority,
      })
    accepted.assertStatus(201)
    const id = (accepted.body() as { requirement: { id: number } }).requirement.id
    const stored = await db.from('requirements').where('id', id).firstOrFail()
    assert.equal(stored.statement, KEPT)
    // The screen may then link the nodes it rests on.
    const linked = await client
      .post(`/requirements/${id}/code-links`)
      .headers(json)
      .loginAs(user)
      .json({ codeKey: proposal?.codeKeys[0] })
    linked.assertStatus(201)

    // Once held, the same rule is a duplicate in the next pass.
    const again = await propose(client, user, review.id)
    again.assertStatus(200)
    assert.deepEqual((again.body() as RuleProposalsOutput).proposals, [])
    assert.equal((again.body() as RuleProposalsOutput).dropped.duplicate, 2)
  })

  test('the cap: a pass that could pass it is refused before any read or call', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id, 1)
    const bound = callBoundUsd(PROVIDER.kind, PROVIDER.model, RULE_PASS_CALL_BOUND) ?? 0
    assert.isAbove(bound, 0)
    // What was spent leaves a little less than one pass's bound under the cap.
    await RequirementReview.query()
      .where('id', review.id)
      .update({ spentUsd: Math.round((1 - bound + 0.000002) * 1e6) / 1e6 })
    const runs = sandboxes.runs.length
    const events = sandboxes.events.length
    const refused = await propose(client, user, review.id)
    refused.assertStatus(409)
    assert.equal(codeOf(refused), 'cap_reached')
    assert.equal(calls.length, 0, 'no model call')
    assert.equal(sandboxes.runs.length, runs, 'nothing read')
    assert.equal(sandboxes.events.length, events, 'the sandbox was not even resumed')
    const row = await RequirementReview.findOrFail(review.id)
    assert.equal(row.rulePasses, 0)
  })

  test('one call at a time per session: a pass and a verdict share the slot', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    // The slot a verdict holds while it runs.
    const slot = await acquireReview(review.id)
    try {
      const busy = await propose(client, user, review.id)
      busy.assertStatus(409)
      assert.equal(codeOf(busy), 'busy')
    } finally {
      if (slot) await releaseReview(review.id, slot)
    }
    assert.equal(calls.length, 0)
    assert.equal(readsOf(sandboxes), 0)
    assert.equal((await RequirementReview.findOrFail(review.id)).rulePasses, 0)
    ;(await propose(client, user, review.id)).assertStatus(200)
  })

  test('a gone sandbox answers 409 sandbox_gone, gives the reservation back, reads nothing', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    sandboxes.expire('sbx-source')
    const gone = await propose(client, user, review.id)
    gone.assertStatus(409)
    assert.equal(codeOf(gone), 'sandbox_gone')
    assert.equal(calls.length, 0)
    const row = await RequirementReview.findOrFail(review.id)
    assert.isNull(row.sandboxId)
    assert.equal(row.rulePasses, 0)
    assert.equal(row.spentUsd, 0)
  })

  test('a sandbox E2B does not confirm cut off is killed and nothing is read', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    sandboxes.isolateFails = true
    const refused = await propose(client, user, review.id)
    refused.assertStatus(409)
    assert.equal(codeOf(refused), 'sandbox_gone')
    assert.equal(readsOf(sandboxes), 0, 'nothing read')
    assert.notInclude(sandboxes.events, 'read')
    assert.include(sandboxes.killedIds, 'sbx-source')
    assert.equal(calls.length, 0)
  })

  test('failures count: a provider error counts its prompt and the most output', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    useModel(failingModel(new Error('provider down')))
    const before = await rowCounts()
    const down = await propose(client, user, review.id)
    down.assertStatus(502)
    assert.properties(down.body() as object, ['reason'])
    const row = await RequirementReview.findOrFail(review.id)
    assert.equal(row.rulePasses, 1)
    assert.equal(row.calls, 0)
    assert.isAbove(row.inputTokens, 0)
    assert.isBelow(row.inputTokens, RULE_PASS_CALL_BOUND.input)
    assert.equal(row.outputTokens, RULE_PASS_LIMITS.outputTokens)
    assert.deepEqual(await rowCounts(), before)
  })

  test('a module that is not one, one with nothing to read, another provider', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    const unknown = await propose(client, user, review.id, 'domain:nowhere')
    unknown.assertStatus(404)
    assert.equal(codeOf(unknown), 'module_not_found')
    const empty = await propose(client, user, review.id, MODULE.empty)
    empty.assertStatus(422)
    assert.equal(codeOf(empty), 'nothing_read')
    const other = await propose(client, user, review.id, MODULE.key, {
      kind: 'mistral',
      model: 'mistral-large-latest',
    })
    other.assertStatus(409)
    assert.equal(codeOf(other), 'provider_changed')
    assert.equal(calls.length, 0)
    assert.equal(readsOf(sandboxes), 0)
    const row = await RequirementReview.findOrFail(review.id)
    assert.equal(row.rulePasses, 0)
    assert.equal(row.spentUsd, 0)
  })

  test('the module list says what each module would read and what a pass may cost', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const list = () =>
      client
        .get(`/projects/${project.id}/requirement-reviews/rule-modules`)
        .qs({ ...PROVIDER, capUsd: 1 })
        .headers(json)
        .loginAs(user)
    // No open session: nothing listed, the screen asks the owner to open one.
    const none = await list()
    none.assertStatus(200)
    const empty = none.body() as RuleModulesOutput
    assert.isNull(empty.review)
    assert.isNull(empty.codeMapId)
    assert.deepEqual(empty.modules, [])
    assert.lengthOf(sandboxes.created, 0, 'listing opens no sandbox')

    const review = await openReview(client, user, project.id)
    const response = await list()
    response.assertStatus(200)
    const body = response.body() as RuleModulesOutput
    // The session's map, the one a pass reads.
    assert.deepEqual(body.review, {
      id: review.id,
      expired: false,
      passes: { made: 0, max: RULE_PASS_LIMITS.modulesPerReview },
    })
    assert.equal(body.codeMapId, review.codeMapId)
    const module = body.modules.find((listed) => listed.key === MODULE.key)
    assert.isTrue(module?.readable)
    assert.equal(
      module?.nodes.validators,
      MODULE.nodes.filter((node) => node.kind === 'validator').length,
    )
    assert.isFalse(body.modules.find((listed) => listed.key === MODULE.empty)?.readable)
    const bound = callBoundUsd(PROVIDER.kind, PROVIDER.model, RULE_PASS_CALL_BOUND) ?? 0
    assert.isTrue(body.priced)
    assert.equal(body.perCall.usd, bound)
    assert.equal(body.perCall.inputTokens, RULE_PASS_CALL_BOUND.input)
    assert.equal(body.passesAllowed, Math.floor(1 / bound))
    assert.equal(body.passesPerReview, RULE_PASS_LIMITS.modulesPerReview)
    assert.lengthOf(sandboxes.created, 1, 'only the session’s own sandbox')
  })

  test('the pass bound is reserved in the database: two passes at once at max - 1, one passes', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    await RequirementReview.query()
      .where('id', review.id)
      .update({ rulePasses: RULE_PASS_LIMITS.modulesPerReview - 1 })
    const answers = await Promise.all([
      reserveCall(review.id, RULE_PASS_CALL),
      reserveCall(review.id, RULE_PASS_CALL),
    ])
    assert.sameMembers(
      answers.map((answer) => ('refused' in answer ? answer.refused : 'reserved')),
      ['reserved', 'passes_full'],
    )
    const row = await RequirementReview.findOrFail(review.id)
    assert.equal(row.rulePasses, RULE_PASS_LIMITS.modulesPerReview)
    assert.equal(row.calls, 0)
  })

  test('verdicts keep PR 7’s bound: passes never count against it', async ({ client, assert }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    const max = REQUIREMENT_REVIEW_LIMITS.requirementsPerReview
    // Every pass the session may make, and one verdict short of the verdicts' bound.
    await RequirementReview.query()
      .where('id', review.id)
      .update({ calls: max - 1, rulePasses: RULE_PASS_LIMITS.modulesPerReview })
    const reserved = await reserveCall(review.id, VERDICT_CALL)
    assert.notProperty(reserved, 'refused', 'a verdict still fits')
    // That one is the last: the next verdict is refused as on main, with main's message.
    const full = await reserveCall(review.id, VERDICT_CALL)
    assert.deepEqual(full, { refused: 'review_full' })
    assert.deepEqual(reviewRefusal('review_full'), {
      error: {
        message: 'This review made as many verdicts as it may: start another one',
        code: 'review_full',
      },
    })
    for (const [code, message] of [
      ['busy', 'Another verdict or opening of this review is running'],
      ['cap_reached', 'The next verdict could pass the cap of this review'],
      [
        'nothing_read',
        'No file of the code linked to this requirement could be read at the commit',
      ],
    ] as const) {
      assert.equal(reviewRefusal(code).error.message, message)
    }
    const row = await RequirementReview.findOrFail(review.id)
    assert.equal(row.calls, max)
    assert.equal(row.rulePasses, RULE_PASS_LIMITS.modulesPerReview)
  })

  test('passes have their own bound: passes_full, whatever the verdicts made', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    // The verdicts' bound reached: a pass still runs, and counts as a pass only.
    await RequirementReview.query()
      .where('id', review.id)
      .update({ calls: REQUIREMENT_REVIEW_LIMITS.requirementsPerReview })
    const passed = await propose(client, user, review.id)
    passed.assertStatus(200)
    assert.deepEqual((passed.body() as RuleProposalsOutput).passes, {
      made: 1,
      max: RULE_PASS_LIMITS.modulesPerReview,
    })
    await RequirementReview.query()
      .where('id', review.id)
      .update({ calls: 0, rulePasses: RULE_PASS_LIMITS.modulesPerReview })
    const reads = readsOf(sandboxes)
    const full = await propose(client, user, review.id)
    full.assertStatus(409)
    assert.deepEqual(full.body(), {
      error: {
        message: 'This review made as many rule passes as it may: start another one',
        code: 'passes_full',
      },
    })
    assert.equal(calls.length, 1, 'no second model call')
    assert.equal(readsOf(sandboxes), reads, 'nothing read')
    const row = await RequirementReview.findOrFail(review.id)
    assert.equal(row.rulePasses, RULE_PASS_LIMITS.modulesPerReview)
    assert.equal(row.calls, 0)
    // On the pass route, a refusal about a pass names a pass.
    const slot = await acquireReview(review.id)
    try {
      const busy = await propose(client, user, review.id)
      assert.equal(
        (busy.body() as { error: { message: string } }).error.message,
        'Another verdict, rule pass or opening of this review is running',
      )
    } finally {
      if (slot) await releaseReview(review.id, slot)
    }
  })

  test('each flag off answers 404 on both routes; another account, flags on, reads 404', async ({
    client,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const review = await openReview(client, user, project.id)
    const stranger = await account(`stranger-${unique()}@example.com`)
    const routes = (who: User) => [
      client
        .get(`/projects/${project.id}/requirement-reviews/rule-modules`)
        .qs(PROVIDER)
        .headers(json)
        .loginAs(who),
      propose(client, who, review.id),
    ]
    for (const request of routes(stranger)) (await request).assertStatus(404)
    for (const flag of FLAGS) {
      await updateFlag(flag, OFF, user)
      for (const request of routes(user)) (await request).assertStatus(404)
      await updateFlag(flag, ON, user)
    }
  })
})
