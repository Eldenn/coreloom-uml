import { readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { Logger } from '@adonisjs/core/logger'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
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
import { AI_RUN_LIMITS, AiRunKind } from '#app/ai-runs/constants/ai-runs'
import AiRun from '#app/ai-runs/models/ai-run'
import { finishRun, markRunning, requestCancel } from '#app/ai-runs/services/ai-runs'
import { type ReviewLoop, runReviewLoop } from '#app/ai-runs/services/review-run'
import type { AiRunOutput } from '#app/ai-runs/validators/ai-runs-output'
import { REPOSITORY_SANDBOX } from '#app/assistant/constants/repository'
import RepositorySandbox from '#app/assistant/services/repository-sandbox'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { GithubFailure } from '#app/github/constants/github'
import GithubApi from '#app/github/services/github-api'
import ProposeCodeRulesJob from '#app/jobs/propose-code-rules_job'
import LanguageModels from '#app/llm/services/language-models'
import Project from '#app/projects/models/project'
import {
  CODE_RULE_PROPOSAL_LIMITS,
  REQUIREMENT_REVIEW_CAP,
  REQUIREMENT_REVIEW_LIMITS,
  RULE_PASS_LIMITS,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import CodeRuleProposal from '#app/requirement-verdicts/models/code-rule-proposal'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import { ruleNodesByModule } from '#app/requirement-verdicts/services/module-rule-nodes'
import { proposeRulesInReview } from '#app/requirement-verdicts/services/propose-rules-in-review'
import {
  acquireReview,
  releaseReview,
} from '#app/requirement-verdicts/services/requirement-review-lock'
import { endReview } from '#app/requirement-verdicts/services/requirement-reviews'
import {
  callBoundUsd,
  RULE_PASS_CALL,
  RULE_PASS_CALL_BOUND,
  VERDICT_CALL,
} from '#app/requirement-verdicts/services/review-cost'
import { reserveCall, reviewExpired } from '#app/requirement-verdicts/services/review-spend'
import type { CodeRuleProposalsOutput } from '#app/requirement-verdicts/validators/code-rule-proposals-output'
import type { RuleModulesOutput } from '#app/requirement-verdicts/validators/requirement-reviews-output'
import User from '#app/users/models/user'
import { type FakeGithubApi, usePrivateRepository, withGithubApp } from '#tests/helpers/fake-github'
import { type FakeSourceSandboxes, useFakeSourceSandbox } from '#tests/helpers/fake-source-sandbox'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { captureLogs, dumpDatabase } from '#tests/helpers/leaks'
import { saveTestLlmKey } from '#tests/helpers/llm-key'
import { openSession } from '#tests/helpers/requirement-reviews'
import { stubDispatch } from '#tests/helpers/webhooks'

/*
 * Rules found in the code without a requirement: a run (`ProposeCodeRulesJob`) makes one pass of
 * the owner's model per business module, in a review session of its own, with a fake sandbox and a
 * fake model (never E2B, never a provider). The route queues the run; the tests run the job
 * themselves. A pass stores its cleaned proposals and nothing of the source.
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
  const second = graph.nodes.find(
    (node) =>
      (node.kind === 'domain' || node.kind === 'module') &&
      node.key !== domain?.key &&
      (byModule.get(node.key) ?? []).length > 0,
  )
  if (!domain || !empty || !second) throw new Error('the committed map holds no module to read')
  return {
    key: domain.key,
    nodes: byModule.get(domain.key) ?? [],
    empty: empty.key,
    second: second.key,
  }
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
      const prompt = JSON.stringify(options.prompt)
      calls.push(prompt)
      await onCall?.()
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
        usage,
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

function start(
  client: Client,
  user: User,
  projectId: number,
  moduleKeys: string[] = [MODULE.key],
  capUsd?: number,
) {
  return client
    .post(`/projects/${projectId}/code-rule-runs`)
    .headers(json)
    .loginAs(user)
    .json({
      moduleKeys,
      provider: PROVIDER,
      locale: 'en',
      ...(capUsd !== undefined ? { capUsd } : {}),
    })
}

/** Runs the job of a queued run in this process, logging through the application's logger. */
async function runJob(runId: number) {
  const job = new ProposeCodeRulesJob()
  job.data = { runId }
  job.logger = logger as unknown as Logger
  await job.process()
}

/** Starts a run through the route, runs its job, and answers the run as it ended. */
async function run(
  client: Client,
  user: User,
  projectId: number,
  moduleKeys: string[] = [MODULE.key],
  capUsd?: number,
) {
  const started = await start(client, user, projectId, moduleKeys, capUsd)
  started.assertStatus(201)
  const { id } = started.body() as AiRunOutput
  await runJob(id)
  return AiRun.findOrFail(id)
}

/** The review session a run opened. */
const reviewOf = (runId: number) => RequirementReview.query().where('aiRunId', runId).firstOrFail()

const statements = async (projectId: number) =>
  (await CodeRuleProposal.query().where('projectId', projectId).orderBy('id', 'asc')).map(
    (proposal) => proposal.statement,
  )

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
  'ai_runs',
] as const

const readsOf = (sandboxes: FakeSourceSandboxes) =>
  sandboxes.runs.filter((ran) => ran.envs.READ_PATH !== undefined).length

/** Every way the commit cannot be opened in a sandbox, and how many sandboxes were started. */
const OPENING_FAILURES: {
  why: string
  outcome: string
  created: number
  arrange: (github: FakeGithubApi, sandboxes: FakeSourceSandboxes) => void
}[] = [
  {
    why: 'an installation token GitHub denies',
    outcome: 'github_access',
    created: 0,
    arrange: (github) => {
      github.token = { ok: false, failure: GithubFailure.Denied }
    },
  },
  {
    why: 'a user GitHub says no longer reads the repository',
    outcome: 'github_access',
    created: 0,
    arrange: (github) => {
      github.access = { ok: true, value: false }
    },
  },
  {
    why: 'a GitHub that does not answer for the token',
    outcome: 'github_unreachable',
    created: 0,
    arrange: (github) => {
      github.token = { ok: false, failure: GithubFailure.Unreachable }
    },
  },
  {
    why: 'a GitHub that does not say whether the user reads the repository',
    outcome: 'github_unreachable',
    created: 0,
    arrange: (github) => {
      github.access = { ok: false, failure: GithubFailure.Unreachable }
    },
  },
  {
    why: 'a commit that cannot be fetched',
    outcome: 'clone_failed',
    created: 1,
    arrange: (_github, sandboxes) => {
      sandboxes.fetchExitCode = 1
    },
  },
  {
    why: 'a sandbox gone during the fetch',
    outcome: 'sandbox_unavailable',
    created: 1,
    arrange: (_github, sandboxes) => {
      sandboxes.fetchExitCode = REPOSITORY_SANDBOX.goneExitCode
    },
  },
  {
    why: 'a sandbox that does not take the credential',
    outcome: 'sandbox_unavailable',
    created: 1,
    arrange: (_github, sandboxes) => {
      sandboxes.writeFails = true
    },
  },
  {
    why: 'a sandbox not confirmed cut off',
    outcome: 'sandbox_unavailable',
    created: 1,
    arrange: (_github, sandboxes) => {
      sandboxes.isolateFails = true
    },
  },
  {
    why: 'an unexpected failure before the clone',
    outcome: 'error',
    created: 0,
    arrange: (github) => {
      github.canRead = async () => {
        throw new Error('unexpected')
      }
    },
  },
  {
    why: 'a sandbox that does not start',
    outcome: 'sandbox_unavailable',
    created: 0,
    arrange: (_github, sandboxes) => {
      sandboxes.available = false
    },
  },
]

test.group('Rules found in the code', (group) => {
  let queued: ReturnType<typeof stubDispatch>
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    queued = stubDispatch(ProposeCodeRulesJob)
    return () => {
      queued.restore()
      drive.restore()
    }
  })
  group.each.teardown(() => {
    app.container.restore(LanguageModels)
    app.container.restore(RepositorySandbox)
    app.container.restore(GithubApi)
  })

  test('a run stores the cleaned proposals of each module and ends done; nothing of the source leaves', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)

    const logs = captureLogs()
    let started: Awaited<ReturnType<typeof start>>
    try {
      started = await start(client, user, project.id, [MODULE.key, MODULE.empty, 'domain:nowhere'])
      started.assertStatus(201)
      await runJob((started.body() as AiRunOutput).id)
    } finally {
      logs.restore()
    }
    const answer = started.body() as AiRunOutput
    assert.equal(answer.kind, AiRunKind.CodeRules)
    assert.equal(answer.status, 'queued')
    // The job's data hold the run's id and nothing else.
    assert.deepEqual(queued.sent, [{ runId: answer.id }])

    const ended = await AiRun.findOrFail(answer.id)
    assert.equal(ended.status, 'done')
    assert.isNull(ended.outcome)
    // A module that is not one and one with nothing to read are passed over, and still counted.
    assert.equal(ended.progressTotal, 3)
    assert.equal(ended.progressDone, 3)
    assert.equal(calls.length, 1)
    assert.include(calls[0], SENTINEL, 'the model read the source')

    // The clone, cut off; then resumed and cut off again before any read; killed at the end.
    assert.deepEqual(sandboxes.events.slice(0, 5), [
      'fetch',
      'isolate',
      'resume',
      'isolate',
      'read',
    ])
    assert.deepEqual(sandboxes.refusedWrites, [])
    assert.isAtMost(readsOf(sandboxes), RULE_PASS_LIMITS.files)
    // Only `read_file` ran: no other command of ours, no command of the model.
    assert.isTrue(
      sandboxes.runs.every(
        (ran) => ran.envs.READ_PATH !== undefined || ran.envs.REPO_COMMIT !== undefined,
      ),
    )
    const review = await reviewOf(answer.id)
    assert.isNotNull(review.endedAt)
    assert.isNull(review.sandboxId)
    assert.deepEqual(sandboxes.killedIds, ['sbx-source'])
    assert.isFalse(sandboxes.isAlive('sbx-source'))

    // The quote, the duplicate, the unanchored rule and the address are gone.
    const listed = await client
      .get(`/projects/${project.id}/code-rule-proposals`)
      .headers(json)
      .loginAs(user)
    listed.assertStatus(200)
    const { data } = listed.body() as CodeRuleProposalsOutput
    assert.deepEqual(
      data.map((proposal) => proposal.statement),
      [KEPT],
    )
    const [proposal] = data
    assert.equal(proposal?.aiRunId, answer.id)
    assert.equal(proposal?.moduleKey, MODULE.key)
    assert.equal(proposal?.category, 'security')
    assert.equal(proposal?.priority, 'must')
    assert.equal(proposal?.commit, COMMIT)
    assert.equal(proposal?.evidence.length, 1)
    const evidence = proposal?.evidence[0]
    assert.equal(
      evidence?.url,
      `${REPOSITORY}/blob/${COMMIT}/${evidence?.path}#L${evidence?.fromLine}-L${evidence?.toLine}`,
    )
    assert.deepEqual(proposal?.codeKeys, [
      MODULE.nodes.find((node) => node.path === evidence?.path)?.key,
    ])

    // The reservation was settled with what was measured, priced; one pass counted, no verdict.
    assert.equal(review.calls, 0)
    assert.equal(review.rulePasses, 1)
    assert.equal(review.inputTokens, 1000)
    assert.equal(review.outputTokens, 100)
    assert.isAbove(review.spentUsd, 0)
    assert.isBelow(
      review.spentUsd,
      callBoundUsd(PROVIDER.kind, PROVIDER.model, RULE_PASS_CALL_BOUND) ?? 0,
    )

    // Nothing of the source in a row, an answer or a log; the rule in its own table only.
    const database = await dumpDatabase()
    assert.notInclude(database, SENTINEL)
    assert.notInclude(database, 'compute7(input)')
    for (const table of REQUIREMENT_TABLES) {
      const rows = await db.from(table).select('*')
      assert.notInclude(JSON.stringify(rows), KEPT, table)
    }
    for (const body of [started.body(), listed.body()]) {
      assert.notInclude(JSON.stringify(body), SENTINEL)
      assert.notInclude(JSON.stringify(body), 'compute7(input)')
    }
    const logged = logs.lines.join('\n')
    assert.include(logged, 'rule pass')
    assert.include(logged, 'code rules run')
    assert.notInclude(logged, SENTINEL)
    assert.notInclude(logged, KEPT)
    assert.notInclude(logged, MODULE.key)
    for (const node of MODULE.nodes) assert.notInclude(logged, node.path)
  })

  test('a rule already stored as a proposal is not stored twice', async ({ client, assert }) => {
    useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    // The second module's pass is told the rule the first one stored, and so is a second run.
    const first = await run(client, user, project.id, [MODULE.key, MODULE.second])
    assert.equal(first.status, 'done')
    assert.equal(calls.length, 2)
    assert.deepEqual(await statements(project.id), [KEPT])
    const second = await run(client, user, project.id)
    assert.equal(second.status, 'done')
    assert.equal(calls.length, 3)
    assert.deepEqual(await statements(project.id), [KEPT])
  })

  test('cancel: no module starts after the request; run cancelled; sandbox killed', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const { model, calls } = echoingModel({
      onCall: async () => {
        const active = await AiRun.query().where('projectId', project.id).firstOrFail()
        await requestCancel(active)
      },
    })
    useModel(model)
    const ended = await run(client, user, project.id, [MODULE.key, MODULE.second])
    assert.equal(ended.status, 'cancelled')
    assert.isNull(ended.outcome)
    assert.equal(calls.length, 1, 'the second module never started')
    assert.equal(ended.progressDone, 1)
    assert.equal(ended.progressTotal, 2)
    // What the module under way found is kept.
    assert.deepEqual(await statements(project.id), [KEPT])
    assert.deepEqual(sandboxes.killedIds, ['sbx-source'])
    assert.isNotNull((await reviewOf(ended.id)).endedAt)
  })

  test('a run cancelled before its job starts opens no sandbox', async ({ client, assert }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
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

  test('the cap stops the run done with cap_reached', async ({ client, assert }) => {
    const sandboxes = useSandboxes()
    // One pass that costs more than the whole cap.
    const { model, calls } = echoingModel({
      usage: {
        ...USAGE,
        inputTokens: { ...USAGE.inputTokens, total: 200_000_000, noCache: 200_000_000 },
      },
    })
    useModel(model)
    const { user, project } = await owner(client)
    const ended = await run(client, user, project.id, [MODULE.key, MODULE.second], 1)
    assert.equal(ended.status, 'done')
    assert.equal(ended.outcome, 'cap_reached')
    assert.equal(ended.capUsd, 1)
    assert.equal(ended.progressDone, 1)
    // The pass that could pass the cap is refused before any read or call.
    assert.equal(calls.length, 1, 'no second model call')
    assert.isAtMost(readsOf(sandboxes), RULE_PASS_LIMITS.files)
    const review = await reviewOf(ended.id)
    assert.equal(review.capUsd, 1)
    assert.equal(review.rulePasses, 1)
    assert.deepEqual(await statements(project.id), [KEPT])
    assert.deepEqual(sandboxes.killedIds, ['sbx-source'])
  })

  test('a cap below one pass is refused before anything is queued', async ({ client, assert }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const bound = callBoundUsd(PROVIDER.kind, PROVIDER.model, RULE_PASS_CALL_BOUND) ?? 0
    const cap = Math.max(0.5, bound) - 0.01
    const refused = await start(client, user, project.id, [MODULE.key], cap)
    refused.assertStatus(422)
    assert.deepEqual(queued.sent, [])
    assert.isNull(await AiRun.query().where('projectId', project.id).first())
  })

  test('500 proposals: run done with proposals_full', async ({ client, assert }) => {
    useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const waiting = (i: number) => ({
      projectId: project.id,
      userId: user.id,
      aiRunId: null,
      moduleKey: MODULE.key,
      statement: `Rule number ${String(i)} waits for the owner.`,
      category: 'functional' as const,
      priority: 'must' as const,
      evidence: [],
      codeKeys: [],
      commit: COMMIT,
      repositoryUrl: REPOSITORY,
    })
    const held = await CodeRuleProposal.createMany(
      Array.from({ length: CODE_RULE_PROPOSAL_LIMITS.perProject }, (_, i) => waiting(i)),
    )
    // Full already: refused before anything is queued.
    const refused = await start(client, user, project.id)
    refused.assertStatus(409)
    assert.equal(codeOf(refused), 'proposals_full')
    assert.deepEqual(queued.sent, [])
    assert.isNull(await AiRun.query().where('projectId', project.id).first())

    // Filled while the run waited: it stops at the module that could not be stored.
    await held[0]?.delete()
    const started = await start(client, user, project.id, [MODULE.key, MODULE.second])
    started.assertStatus(201)
    await CodeRuleProposal.create(waiting(CODE_RULE_PROPOSAL_LIMITS.perProject))
    const { id } = started.body() as AiRunOutput
    await runJob(id)
    const ended = await AiRun.findOrFail(id)
    assert.equal(ended.status, 'done')
    assert.equal(ended.outcome, 'proposals_full')
    assert.equal(calls.length, 1, 'the run stops at the module that could not be stored')
    assert.lengthOf(await statements(project.id), CODE_RULE_PROPOSAL_LIMITS.perProject)
  })

  test('a run ended meanwhile (the sweep) stops its job before the next module', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const { model, calls } = echoingModel({
      onCall: async () => {
        const active = await AiRun.query().where('projectId', project.id).firstOrFail()
        await finishRun(active.id, 'failed', 'interrupted')
      },
    })
    useModel(model)
    const ended = await run(client, user, project.id, [MODULE.key, MODULE.second])
    assert.equal(calls.length, 1, 'the second module never started')
    assert.equal(ended.status, 'failed')
    assert.equal(ended.outcome, 'interrupted')
    assert.equal(ended.progressDone, 0, 'an ended run is not written again')
    assert.isNotNull((await reviewOf(ended.id)).endedAt)
    assert.deepEqual(sandboxes.killedIds, ['sbx-source'])
  })

  test('delivered again while its run is under way: the run and its session end, nothing is read', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const started = await start(client, user, project.id)
    started.assertStatus(201)
    const { id } = started.body() as AiRunOutput
    // The worker died after it opened the session.
    await markRunning(id, 1)
    const left = await openSession(project, user, PROVIDER)
    await RequirementReview.query().where('id', left.id).update({ aiRunId: id })
    await runJob(id)
    const ended = await AiRun.findOrFail(id)
    assert.equal(ended.status, 'failed')
    assert.equal(ended.outcome, 'interrupted')
    assert.isNotNull((await RequirementReview.findOrFail(left.id)).endedAt)
    assert.deepEqual(sandboxes.killedIds, ['sbx-source'])
    assert.lengthOf(sandboxes.created, 1, 'no second sandbox')
    assert.equal(calls.length, 0)
    // The project is free again.
    ;(await start(client, user, project.id)).assertStatus(201)
  })

  test('the loop: the two-hour limit stops the run, and a session ended by another reads interrupted', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const loop = (runId: number, item: ReviewLoop<number>['item'], now?: () => number) =>
      runReviewLoop<number>({
        runId,
        kind: AiRunKind.CodeRules,
        logger: logger as unknown as Logger,
        label: 'test run',
        items: () => [1, 2, 3],
        item,
        counts: (items) => ({ items }),
        now,
      })
    const queuedId = async () => {
      const started = await start(client, user, project.id)
      started.assertStatus(201)
      return (started.body() as AiRunOutput).id
    }

    let clock = 0
    let items = 0
    const late = await queuedId()
    await loop(
      late,
      async () => {
        items += 1
        clock += AI_RUN_LIMITS.hardLimitMs + 1
        return null
      },
      () => clock,
    )
    const timedOut = await AiRun.findOrFail(late)
    assert.equal(timedOut.status, 'failed')
    assert.equal(timedOut.outcome, 'time_limit')
    assert.equal(items, 1, 'no item starts past the limit')
    assert.equal(timedOut.progressDone, 1)
    assert.isNotNull((await reviewOf(late)).endedAt)
    assert.deepEqual(sandboxes.killedIds, ['sbx-source'])

    // Its sandbox is gone and its session was ended by something else: no new sandbox.
    const taken = await queuedId()
    await loop(taken, async ({ review }) => {
      await endReview(review)
      return 'sandbox_gone'
    })
    const interrupted = await AiRun.findOrFail(taken)
    assert.equal(interrupted.status, 'failed')
    assert.equal(interrupted.outcome, 'interrupted')
    assert.lengthOf(sandboxes.created, 2)
  })

  test('flags turned off since the run was queued end it failed, with no sandbox', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const started = await start(client, user, project.id)
    started.assertStatus(201)
    const { id, capUsd } = started.body() as AiRunOutput
    assert.equal(capUsd, REQUIREMENT_REVIEW_CAP.defaultUsd, 'the default cap is the run’s')
    await updateFlag(FeatureFlagKey.CodeGraph, OFF, user)
    await runJob(id)
    const ended = await AiRun.findOrFail(id)
    assert.equal(ended.status, 'failed')
    assert.equal(ended.outcome, 'error')
    assert.lengthOf(sandboxes.created, 0)
    assert.equal(calls.length, 0)
  })

  test('a second run while one is active answers 409', async ({ client, assert }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const first = await start(client, user, project.id)
    first.assertStatus(201)
    const second = await start(client, user, project.id)
    second.assertStatus(409)
    assert.equal(codeOf(second), 'run_in_progress')
    assert.lengthOf(queued.sent, 1)
    // Once it ended, another may start.
    await runJob((first.body() as AiRunOutput).id)
    ;(await start(client, user, project.id)).assertStatus(201)
  })

  test('a run ends the session still open, and a project without a map answers 409', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const open = await openSession(project, user, PROVIDER)
    const ended = await run(client, user, project.id)
    assert.equal(ended.status, 'done')
    assert.isNotNull((await RequirementReview.findOrFail(open.id)).endedAt)
    assert.sameMembers(sandboxes.killedIds, ['sbx-source', 'sbx-source-2'])

    const bare = await Project.create({ userId: user.id, name: 'Bare', description: null })
    const refused = await start(client, user, bare.id)
    refused.assertStatus(409)
    assert.equal(codeOf(refused), 'no_map')
  })

  test('a gone sandbox is opened again once and the module read again', async ({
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
    const ended = await run(client, user, project.id)
    assert.equal(ended.status, 'done')
    assert.lengthOf(sandboxes.created, 2)
    assert.equal(calls.length, 1)
    const review = await reviewOf(ended.id)
    // The pass that read nothing gave its reservation back.
    assert.equal(review.rulePasses, 1)
    assert.deepEqual(await statements(project.id), [KEPT])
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
    const ended = await run(client, user, project.id, [MODULE.key, MODULE.second])
    assert.equal(ended.status, 'failed')
    assert.equal(ended.outcome, 'sandbox_unavailable')
    assert.equal(calls.length, 0)
    assert.lengthOf(sandboxes.created, 2, 'one new sandbox, no more')
    const review = await reviewOf(ended.id)
    assert.equal(review.rulePasses, 0)
    assert.equal(review.spentUsd, 0)
    assert.isNotNull(review.endedAt)
  })

  for (const { why, outcome, created, arrange } of OPENING_FAILURES) {
    test(`${why} ends the run failed, ${outcome}`, async ({ client, assert, cleanup }) => {
      cleanup(withGithubApp())
      const sandboxes = useSandboxes()
      const { model, calls } = echoingModel()
      useModel(model)
      const { user, project } = await owner(client)
      const github = await usePrivateRepository(user.id, sandboxes)
      arrange(github, sandboxes)
      const ended = await run(client, user, project.id)
      assert.equal(ended.status, 'failed')
      assert.equal(ended.outcome, outcome)
      assert.lengthOf(sandboxes.created, created)
      assert.lengthOf(sandboxes.killedIds, created, 'no sandbox is left running')
      assert.lengthOf(github.revoked, github.token.ok ? 1 : 0)
      assert.equal(calls.length, 0)
    })
  }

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
    sandboxes.available = false
    const closed = await run(client, user, project.id)
    assert.equal(closed.status, 'failed')
    assert.equal(closed.outcome, 'sandbox_unavailable')

    sandboxes.available = true
    broke = true
    const logs = captureLogs()
    let broken: AiRun
    try {
      broken = await run(client, user, project.id)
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
    assert.equal(review.rulePasses, 0)
    assert.isFalse(sandboxes.isAlive('sbx-source'))
  })

  test('failures count: a provider error ends the run failed and counts its prompt and the most output', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    useModel(failingModel(new Error('provider down')))
    const ended = await run(client, user, project.id, [MODULE.key, MODULE.second])
    assert.equal(ended.status, 'failed')
    assert.equal(ended.outcome, 'provider_failed')
    assert.equal(ended.progressDone, 0)
    const row = await reviewOf(ended.id)
    assert.equal(row.rulePasses, 1, 'the run stopped at the first failure')
    assert.equal(row.calls, 0)
    assert.isAbove(row.inputTokens, 0)
    assert.isBelow(row.inputTokens, RULE_PASS_CALL_BOUND.input)
    assert.equal(row.outputTokens, RULE_PASS_LIMITS.outputTokens)
    assert.deepEqual(await statements(project.id), [])
    assert.deepEqual(sandboxes.killedIds, ['sbx-source'])
  })

  test('a provider that cannot be used is refused before anything is queued', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    const refused = await client
      .post(`/projects/${project.id}/code-rule-runs`)
      .headers(json)
      .loginAs(user)
      .json({ moduleKeys: [MODULE.key], provider: { kind: 'openai', model: 'gpt-5' } })
    assert.include([404, 422], refused.status())
    assert.deepEqual(queued.sent, [])
    const tooMany = await start(
      client,
      user,
      project.id,
      Array.from({ length: RULE_PASS_LIMITS.modulesPerReview + 1 }, (_, i) => `domain:m${i}`),
    )
    tooMany.assertStatus(422)
    ;(await start(client, user, project.id, [])).assertStatus(422)
  })

  test('one call at a time per session: a pass and a verdict share the slot', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { model, calls } = echoingModel()
    useModel(model)
    const { user, project } = await owner(client)
    const review = await openSession(project, user, PROVIDER)
    const pass = () =>
      proposeRulesInReview({
        review,
        moduleKey: MODULE.key,
        provider: PROVIDER,
        locale: 'en',
        user,
        startedAt: performance.now(),
      })
    // The slot a verdict holds while it runs.
    const slot = await acquireReview(review.id)
    try {
      assert.deepEqual(await pass(), { kind: 'refused', refusal: 'busy' })
    } finally {
      if (slot) await releaseReview(review.id, slot)
    }
    assert.equal(calls.length, 0)
    assert.equal(readsOf(sandboxes), 0)
    assert.equal((await RequirementReview.findOrFail(review.id)).rulePasses, 0)
    assert.equal((await pass()).kind, 'proposed')
  })

  test('a run’s session lives as long as a run may, another an hour', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const ended = await run(client, user, project.id)
    const ofRun = await reviewOf(ended.id)
    const other = await openSession(project, user, PROVIDER)
    const later = (ms: number) => ofRun.createdAt.plus({ milliseconds: ms })
    assert.isFalse(reviewExpired(ofRun, later(REQUIREMENT_REVIEW_LIMITS.maxAgeMs + 60_000)))
    assert.isTrue(reviewExpired(ofRun, later(AI_RUN_LIMITS.hardLimitMs + 60_000)))
    assert.isTrue(
      reviewExpired(
        other,
        other.createdAt.plus({ milliseconds: REQUIREMENT_REVIEW_LIMITS.maxAgeMs + 60_000 }),
      ),
    )
  })

  test('the module list reads the newest ready map: what each module would read, what a pass may cost', async ({
    client,
    assert,
  }) => {
    const sandboxes = useSandboxes()
    const { user, project } = await owner(client)
    const response = await client
      .get(`/projects/${project.id}/requirement-reviews/rule-modules`)
      .qs({ ...PROVIDER, capUsd: 1 })
      .headers(json)
      .loginAs(user)
    response.assertStatus(200)
    const body = response.body() as RuleModulesOutput
    assert.isNumber(body.codeMapId)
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
    assert.equal(body.passesPerRun, RULE_PASS_LIMITS.modulesPerReview)
    assert.equal(body.minCapUsd, Math.max(0.5, bound))
    assert.lengthOf(sandboxes.created, 0, 'listing opens no sandbox')

    // Without a map, nothing is listed.
    const bare = await Project.create({ userId: user.id, name: 'Bare', description: null })
    const none = await client
      .get(`/projects/${bare.id}/requirement-reviews/rule-modules`)
      .qs(PROVIDER)
      .headers(json)
      .loginAs(user)
    none.assertStatus(200)
    assert.isNull((none.body() as RuleModulesOutput).codeMapId)
    assert.deepEqual((none.body() as RuleModulesOutput).modules, [])
  })

  test('the pass bound is reserved in the database: two passes at once at max - 1, one passes', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    const { user, project } = await owner(client)
    const review = await openSession(project, user, PROVIDER)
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
    const review = await openSession(project, user, PROVIDER)
    const max = REQUIREMENT_REVIEW_LIMITS.requirementsPerReview
    // Every pass the session may make, and one verdict short of the verdicts' bound.
    await RequirementReview.query()
      .where('id', review.id)
      .update({ calls: max - 1, rulePasses: RULE_PASS_LIMITS.modulesPerReview })
    const reserved = await reserveCall(review.id, VERDICT_CALL)
    assert.notProperty(reserved, 'refused', 'a verdict still fits')
    // That one is the last: the next verdict is refused.
    const full = await reserveCall(review.id, VERDICT_CALL)
    assert.deepEqual(full, { refused: 'review_full' })
    const row = await RequirementReview.findOrFail(review.id)
    assert.equal(row.calls, max)
    assert.equal(row.rulePasses, RULE_PASS_LIMITS.modulesPerReview)
  })

  test('each flag off answers 404 on both routes; another account, flags on, reads 404', async ({
    client,
    assert,
  }) => {
    useSandboxes()
    useModel(echoingModel().model)
    const { user, project } = await owner(client)
    const stranger = await account(`stranger-${unique()}@example.com`)
    const routes = (who: User) => [
      client
        .get(`/projects/${project.id}/requirement-reviews/rule-modules`)
        .qs(PROVIDER)
        .headers(json)
        .loginAs(who),
      start(client, who, project.id),
    ]
    for (const request of routes(stranger)) (await request).assertStatus(404)
    for (const flag of FLAGS) {
      await updateFlag(flag, OFF, user)
      for (const request of routes(user)) (await request).assertStatus(404)
      await updateFlag(flag, ON, user)
    }
    assert.deepEqual(queued.sent, [])
  })
})
