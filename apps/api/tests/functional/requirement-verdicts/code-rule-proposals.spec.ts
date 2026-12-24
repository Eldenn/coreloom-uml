import { readFileSync } from 'node:fs'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { AiRunKind, AiRunStatus } from '#app/ai-runs/constants/ai-runs'
import AiRun from '#app/ai-runs/models/ai-run'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import Project from '#app/projects/models/project'
import { CODE_RULE_PROPOSAL_LIMITS } from '#app/requirement-verdicts/constants/requirement-reviews'
import CodeRuleProposal from '#app/requirement-verdicts/models/code-rule-proposal'
import RequirementCodeLink from '#app/requirement-verdicts/models/requirement-code-link'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import {
  acceptRuleProposal,
  acceptRuleProposals,
  storedStatements,
  storeRuleProposals,
} from '#app/requirement-verdicts/services/code-rule-proposals'
import { readLinkableMap } from '#app/requirement-verdicts/services/linkable-nodes'
import type {
  AcceptedCodeRuleOutput,
  AcceptedCodeRulesOutput,
  CodeRuleProposalsOutput,
} from '#app/requirement-verdicts/validators/code-rule-proposals-output'
import { REQUIREMENT_LIMITS } from '#app/requirements/constants/requirement'
import Requirement from '#app/requirements/models/requirement'
import { createRequirement } from '#app/requirements/services/requirement-writes'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { committedProject, whileProjectLocked } from '#tests/helpers/project-lock'

/* The rules found in the code, stored until the owner accepts one or deletes it. */

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const REPOSITORY = 'https://github.com/acme/shop'
const COMMIT = 'a'.repeat(40)
const FLAGS = [
  FeatureFlagKey.CodeMaps,
  FeatureFlagKey.DesignRecords,
  FeatureFlagKey.RequirementVerdicts,
  FeatureFlagKey.CodeGraph,
] as const
const COMMITTED_MAP = readFileSync(
  app.makePath('../../packages/codemap/fixtures/coreloom-uml-map.json.gz'),
)

const unique = () => Math.random().toString(36).slice(2)

async function account() {
  const user = await User.create({
    email: `code-rule-proposals-${unique()}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  for (const flag of FLAGS) await updateFlag(flag, ON, user)
  return user
}

async function owner() {
  const user = await account()
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  return { user, project }
}

function proposal(project: Project, overrides: Partial<CodeRuleProposal> = {}) {
  return CodeRuleProposal.create({
    projectId: project.id,
    userId: project.userId,
    aiRunId: null,
    moduleKey: 'domain:apps/api/app/projects',
    statement: 'A project keeps its name between 1 and 120 characters.',
    category: 'functional',
    priority: 'must',
    evidence: [
      { path: 'apps/api/app/projects/validators/projects-input.ts', fromLine: 3, toLine: 5 },
    ],
    codeKeys: [],
    commit: COMMIT,
    repositoryUrl: REPOSITORY,
    ...overrides,
  })
}

/** Fills the project up to `count` requirements. */
function requirements(project: Project, count: number) {
  return Requirement.createMany(
    Array.from({ length: count }, (_, i) => ({
      projectId: project.id,
      userId: project.userId,
      category: 'functional' as const,
      priority: 'must' as const,
      statement: `Requirement ${String(i)}`,
      measure: null,
    })),
  )
}

test.group('Rule proposals', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })

  test('lists stored proposals with evidence links; another account reads 404', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    const second = await proposal(project, { moduleKey: 'domain:b' })
    const first = await proposal(project, { moduleKey: 'domain:a' })

    const response = await client
      .get(`/projects/${project.id}/code-rule-proposals`)
      .headers(json)
      .loginAs(user)
    response.assertStatus(200)
    const { data } = response.body() as CodeRuleProposalsOutput
    assert.deepEqual(
      data.map((row) => row.id),
      [first.id, second.id],
    )
    assert.equal(
      data[0]?.evidence[0]?.url,
      `${REPOSITORY}/blob/${COMMIT}/apps/api/app/projects/validators/projects-input.ts#L3-L5`,
    )

    const stranger = await account()
    const other = await client
      .get(`/projects/${project.id}/code-rule-proposals`)
      .headers(json)
      .loginAs(stranger)
    other.assertStatus(404)
    const deleted = await client
      .delete(`/code-rule-proposals/${first.id}`)
      .headers(json)
      .loginAs(stranger)
    deleted.assertStatus(404)
  })

  test('delete one and delete all', async ({ client, assert }) => {
    const { user, project } = await owner()
    const one = await proposal(project)
    await proposal(project)
    await proposal(project)

    const single = await client.delete(`/code-rule-proposals/${one.id}`).headers(json).loginAs(user)
    single.assertStatus(204)
    assert.isNull(await CodeRuleProposal.find(one.id))
    assert.lengthOf(await CodeRuleProposal.query().where('projectId', project.id), 2)

    const all = await client
      .delete(`/projects/${project.id}/code-rule-proposals`)
      .headers(json)
      .loginAs(user)
    all.assertStatus(204)
    assert.lengthOf(await CodeRuleProposal.query().where('projectId', project.id), 0)
  })

  test('accept creates the requirement, links the keys still in the newest map, deletes the proposal', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    const upload = await client
      .post(`/projects/${project.id}/code-maps`)
      .headers(json)
      .loginAs(user)
      .file('file', COMMITTED_MAP, { filename: 'map.json.gz' })
    upload.assertStatus(201)
    const codeMap = await latestReadyCodeMap(project.id)
    const read = codeMap ? await readLinkableMap(codeMap) : 'no_graph'
    if (read === 'no_graph') throw new Error('the map has no graph')
    const [present] = read.nodes.keys()
    if (!present) throw new Error('the map has no linkable node')
    const row = await proposal(project, { codeKeys: [present, 'domain:gone/from/the/map'] })

    const response = await client
      .post(`/code-rule-proposals/${row.id}/accept`)
      .headers(json)
      .loginAs(user)
    response.assertStatus(201)
    const body = response.body() as AcceptedCodeRuleOutput
    assert.equal(body.linked, 1)
    assert.equal(body.leftOut, 1)
    const requirement = await Requirement.findOrFail(body.requirementId)
    assert.equal(requirement.statement, row.statement)
    assert.equal(requirement.projectId, project.id)
    const links = await RequirementCodeLink.query().where('requirementId', requirement.id)
    assert.deepEqual(
      links.map((link) => link.codeKey),
      [present],
    )
    assert.isNull(await CodeRuleProposal.find(row.id))
  })

  test('accept at the requirements limit answers 409 and keeps the proposal', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    await requirements(project, REQUIREMENT_LIMITS.perProject)
    const row = await proposal(project)

    const response = await client
      .post(`/code-rule-proposals/${row.id}/accept`)
      .headers(json)
      .loginAs(user)
    response.assertStatus(409)
    assert.isNotNull(await CodeRuleProposal.find(row.id))
  })

  test('two accepts of one proposal at once make one requirement; a deleted one reads 404', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    const row = await proposal(project, { codeKeys: ['domain:a', 'domain:a'] })
    const outcomes = await Promise.all([
      acceptRuleProposal(row, project),
      acceptRuleProposal(row, project),
    ])
    assert.sameMembers(
      outcomes.map((outcome) => (typeof outcome === 'string' ? outcome : 'accepted')),
      ['accepted', 'not_found'],
    )
    const accepted = outcomes.find((outcome) => typeof outcome !== 'string')
    assert.deepEqual(
      accepted && typeof accepted !== 'string' ? [accepted.linked, accepted.leftOut] : null,
      [0, 1],
    )
    assert.lengthOf(await Requirement.query().where('projectId', project.id), 1)

    const again = await client
      .post(`/code-rule-proposals/${row.id}/accept`)
      .headers(json)
      .loginAs(user)
    again.assertStatus(404)
    assert.lengthOf(await Requirement.query().where('projectId', project.id), 1)
  })

  test('storeRuleProposals stops at 500', async ({ assert }) => {
    const { user, project } = await owner()
    const run = await AiRun.create({
      userId: user.id,
      projectId: project.id,
      kind: AiRunKind.CodeRules,
      status: AiRunStatus.Running,
      providerKind: 'mistral',
      providerModel: 'mistral-small-latest',
      capUsd: 5,
      params: {},
      progressDone: 0,
      progressTotal: 1,
      outcome: null,
    })
    const review = await RequirementReview.create({
      projectId: project.id,
      userId: user.id,
      codeMapId: null,
      repositoryUrl: REPOSITORY,
      commit: COMMIT,
      providerKind: 'mistral',
      providerModel: 'mistral-small-latest',
      capUsd: 5,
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
    })
    await CodeRuleProposal.createMany(
      Array.from({ length: CODE_RULE_PROPOSAL_LIMITS.perProject - 1 }, (_, i) => ({
        projectId: project.id,
        userId: user.id,
        aiRunId: null,
        moduleKey: 'domain:a',
        statement: `Rule ${String(i)}`,
        category: 'functional' as const,
        priority: 'must' as const,
        evidence: [],
        codeKeys: [],
        commit: COMMIT,
        repositoryUrl: REPOSITORY,
      })),
    )
    const rule = (statement: string) => ({
      statement,
      category: 'security' as const,
      priority: 'should' as const,
      evidence: [{ path: 'a.ts', fromLine: 1, toLine: 2 }],
      codeKeys: ['domain:b'],
    })

    const outcome = await storeRuleProposals(run, review, 'domain:b', [
      rule('New one'),
      rule('New two'),
      rule('New three'),
    ])
    assert.deepEqual(outcome, { stored: 1, full: true })
    const kept = await CodeRuleProposal.query()
      .where('projectId', project.id)
      .where('moduleKey', 'domain:b')
    assert.lengthOf(kept, 1)
    assert.equal(kept[0]?.aiRunId, run.id)
    assert.equal(kept[0]?.commit, COMMIT)
    assert.lengthOf(await storedStatements(project.id), CODE_RULE_PROPOSAL_LIMITS.perProject)
  })
})

type Client = TestContext['client']

const batch = (
  client: Client,
  user: User,
  project: Project,
  action: 'accept' | 'delete',
  ids: unknown,
) =>
  client
    .post(`/projects/${project.id}/code-rule-proposals/${action}`)
    .headers(json)
    .loginAs(user)
    .json({ ids })

const waiting = (project: Project) =>
  CodeRuleProposal.query().where('projectId', project.id).orderBy('id')
const held = (project: Project) => Requirement.query().where('projectId', project.id).orderBy('id')
const linksOf = (project: Project) => RequirementCodeLink.query().where('projectId', project.id)

/** Uploads the committed map to the project and answers the first `count` keys a link may name. */
async function mappedKeys(client: Client, user: User, project: Project, count: number) {
  const upload = await client
    .post(`/projects/${project.id}/code-maps`)
    .headers(json)
    .loginAs(user)
    .file('file', COMMITTED_MAP, { filename: 'map.json.gz' })
  upload.assertStatus(201)
  const codeMap = await latestReadyCodeMap(project.id)
  const read = codeMap ? await readLinkableMap(codeMap) : 'no_graph'
  if (read === 'no_graph') throw new Error('the map has no graph')
  const keys = [...read.nodes.keys()].slice(0, count)
  if (keys.length < count) throw new Error('the map has too few linkable nodes')
  return keys
}

test.group('Rule proposals by batch', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })

  test('accept makes the requirements, links their keys and deletes the rules', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    const [first, second] = await mappedKeys(client, user, project, 2)
    const rules = [
      await proposal(project, { statement: 'One', codeKeys: [first, first], priority: 'should' }),
      await proposal(project, { statement: 'Two', codeKeys: [second, 'domain:gone'] }),
      await proposal(project, { statement: 'Three', category: 'security' }),
    ]

    const response = await batch(
      client,
      user,
      project,
      'accept',
      rules.map((rule) => rule.id).reverse(),
    )
    response.assertStatus(200)
    assert.deepEqual(response.body() as AcceptedCodeRulesOutput, {
      accepted: 3,
      missing: 0,
      linked: 2,
      leftOut: 1,
    })
    assert.lengthOf(await waiting(project), 0)
    const made = await held(project)
    assert.deepEqual(
      made.map(({ statement, category, priority, userId }) => [
        statement,
        category,
        priority,
        userId,
      ]),
      [
        ['One', 'functional', 'should', user.id],
        ['Two', 'functional', 'must', user.id],
        ['Three', 'security', 'must', user.id],
      ],
    )
    assert.sameDeepMembers(
      (await linksOf(project)).map((link) => [
        link.requirementId,
        link.codeKey,
        link.state,
        link.origin,
      ]),
      [
        [made[0]?.id, first, 'confirmed', 'owner'],
        [made[1]?.id, second, 'confirmed', 'owner'],
      ],
    )
  })

  test('delete removes the rules named and only them', async ({ client, assert }) => {
    const { user, project } = await owner()
    const [one, two, kept] = [
      await proposal(project),
      await proposal(project),
      await proposal(project),
    ]
    const response = await batch(client, user, project, 'delete', [one.id, two.id])
    response.assertStatus(200)
    assert.deepEqual(response.body(), { deleted: 2 })
    assert.deepEqual(
      (await waiting(project)).map((rule) => rule.id),
      [kept.id],
    )
    assert.lengthOf(await held(project), 0)
  })

  for (const action of ['accept', 'delete'] as const) {
    test(`${action} refuses an invalid body, a guest, a stranger and a flag off`, async ({
      client,
      assert,
    }) => {
      const { user, project } = await owner()
      const rule = await proposal(project)
      const invalid = [
        [],
        Array.from({ length: 501 }, (_, i) => i + 1),
        [rule.id, rule.id],
        ['one'],
        [String(rule.id)],
        [1.5],
        [0],
        [2 ** 31],
        undefined,
      ]
      for (const ids of invalid) {
        ;(await batch(client, user, project, action, ids)).assertStatus(422)
      }
      const guest = await client
        .post(`/projects/${project.id}/code-rule-proposals/${action}`)
        .headers(json)
        .json({ ids: [rule.id] })
      guest.assertStatus(401)
      const stranger = await account()
      ;(await batch(client, stranger, project, action, [rule.id])).assertStatus(404)
      for (const flag of FLAGS) {
        await updateFlag(flag, { enabled: false, rollout: 0, rules: [] }, user)
        ;(await batch(client, user, project, action, [rule.id])).assertStatus(404)
        await updateFlag(flag, ON, user)
      }
      assert.lengthOf(await waiting(project), 1)
      assert.lengthOf(await held(project), 0)
    })
  }

  test("another project's rules are missing, and stay", async ({ client, assert }) => {
    const { user, project } = await owner()
    const other = await Project.create({ userId: user.id, name: 'Other', description: null })
    const mine = await proposal(project)
    const elsewhere = await proposal(other)

    const deleted = await batch(client, user, project, 'delete', [elsewhere.id])
    deleted.assertStatus(200)
    assert.deepEqual(deleted.body(), { deleted: 0 })
    const accepted = await batch(client, user, project, 'accept', [mine.id, elsewhere.id])
    accepted.assertStatus(200)
    assert.deepEqual(accepted.body(), { accepted: 1, missing: 1, linked: 0, leftOut: 0 })
    assert.lengthOf(await waiting(other), 1)
    assert.lengthOf(await held(other), 0)
  })

  test('accept past the room left answers 409 and writes nothing', async ({ client, assert }) => {
    const { user, project } = await owner()
    const [key] = await mappedKeys(client, user, project, 1)
    await requirements(project, 499)
    const rules = [
      await proposal(project, { codeKeys: [key] }),
      await proposal(project, { codeKeys: [key] }),
    ]
    const ids = rules.map((rule) => rule.id)
    ;(await batch(client, user, project, 'accept', ids)).assertStatus(409)
    assert.lengthOf(await held(project), 499)
    assert.lengthOf(await waiting(project), 2)
    assert.lengthOf(await linksOf(project), 0)
  })

  test('accepts 500 rules of 20 code keys each', async ({ client, assert }) => {
    const { user, project } = await owner()
    const keys = await mappedKeys(client, user, project, 20)
    await CodeRuleProposal.createMany(
      Array.from({ length: CODE_RULE_PROPOSAL_LIMITS.perProject }, (_, i) => ({
        projectId: project.id,
        userId: user.id,
        aiRunId: null,
        moduleKey: 'domain:a',
        statement: `Rule ${String(i)}`,
        category: 'functional' as const,
        priority: 'must' as const,
        evidence: [],
        codeKeys: keys,
        commit: COMMIT,
        repositoryUrl: REPOSITORY,
      })),
    )
    const ids = (await waiting(project)).map((rule) => rule.id)

    const started = performance.now()
    const response = await batch(client, user, project, 'accept', ids)
    const elapsed = Math.round(performance.now() - started)
    response.assertStatus(200)
    assert.deepEqual(response.body(), { accepted: 500, missing: 0, linked: 10_000, leftOut: 0 })
    assert.lengthOf(await held(project), 500)
    assert.lengthOf(await linksOf(project), 10_000)
    console.info(`accepting 500 rules of 20 code keys: ${elapsed} ms`)
  }).timeout(60_000)
})

test.group('Rule proposals - writers of one project at once', () => {
  test('an accept and a creation at 499 make one requirement', async ({ assert, cleanup }) => {
    const { project, remove } = await committedProject(`rules-last-place-${unique()}@example.com`)
    cleanup(remove)
    await requirements(project, 499)
    const row = await proposal(project)

    const outcomes = await whileProjectLocked(
      project.id,
      () => acceptRuleProposal(row, project),
      () =>
        createRequirement(project, {
          category: 'functional',
          priority: 'must',
          statement: 'Typed by hand.',
        }),
    )
    assert.lengthOf(
      outcomes.filter((outcome) => outcome === 'full'),
      1,
    )
    assert.lengthOf(await held(project), 500)
  })

  test('two batches over the same rules accept each once', async ({ assert, cleanup }) => {
    const { project, remove } = await committedProject(`rules-two-batches-${unique()}@example.com`)
    cleanup(remove)
    const ids: number[] = []
    for (let i = 0; i < 20; i += 1) ids.push((await proposal(project)).id)

    const [one, two] = await whileProjectLocked(
      project.id,
      () => acceptRuleProposals(project, ids),
      () => acceptRuleProposals(project, [...ids].reverse()),
    )
    if (one === 'full' || two === 'full') throw new Error('there was room for every rule')
    assert.equal(one.accepted + two.accepted, ids.length)
    assert.equal(one.missing + two.missing, ids.length)
    assert.lengthOf(await held(project), ids.length)
    assert.lengthOf(await waiting(project), 0)
  })

  test('a batch and an accept of one of its rules do not deadlock', async ({ assert, cleanup }) => {
    const { project, remove } = await committedProject(`rules-deadlock-${unique()}@example.com`)
    cleanup(remove)
    const rules = [await proposal(project), await proposal(project)]

    // The batch is first to get the project: were the single accept to hold its proposal while it
    // waits for the project, each would wait for the other.
    const [batched, single] = await whileProjectLocked(
      project.id,
      () =>
        acceptRuleProposals(
          project,
          rules.map((rule) => rule.id),
        ),
      () => acceptRuleProposal(rules[1], project),
    )
    assert.deepEqual(batched, { accepted: 2, missing: 0, linked: 0, leftOut: 0 })
    assert.equal(single, 'not_found')
    assert.lengthOf(await held(project), 2)
  })
})
