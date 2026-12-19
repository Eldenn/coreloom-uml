import { readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import { type CodeMap as CodeMapValue, parseCodeMap } from '@coreloom-uml/codemap'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import type { LanguageModel } from '@coreloom-uml/llm'
import { failingModel, MockLanguageModelV4 } from '@coreloom-uml/llm/testing'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import type { CreatedApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'
import type { CodeMapOutput } from '#app/code-maps/validators/code-maps-output'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import LanguageModels from '#app/llm/services/language-models'
import Project from '#app/projects/models/project'
import { REQUIREMENT_LINK_LIMITS } from '#app/requirement-verdicts/constants/requirement-code-links'
import RequirementCodeLink from '#app/requirement-verdicts/models/requirement-code-link'
import { decideLink } from '#app/requirement-verdicts/services/requirement-code-links'
import type {
  RequirementCodeLinkSavedOutput,
  RequirementCodeLinksOutput,
  RequirementLinkProposalOutput,
} from '#app/requirement-verdicts/validators/requirement-code-links-output'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { captureLogs } from '#tests/helpers/leaks'
import { saveTestLlmKey } from '#tests/helpers/llm-key'

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 100, rules: [] }
const PASSWORD = 'a-very-strong-passphrase'
const PROVIDER = { kind: 'mistral', model: 'mistral-small-latest' } as const
const COMMITTED_MAP = readFileSync(
  app.makePath('../../packages/codemap/fixtures/coreloom-uml-map.json.gz'),
)
/** The requirement's words: invented, to look for in the logs. */
const STATEMENT = 'The Quorvexa owner uploads code maps to projects.'

function committedMap(): CodeMapValue {
  const parsed = parseCodeMap(JSON.parse(gunzipSync(COMMITTED_MAP).toString('utf8')))
  if (!parsed.ok) throw new Error('the committed map no longer reads')
  return parsed.map
}

/** A validator of the committed map: a node linked by hand that a second map leaves out. */
function aValidator(map: CodeMapValue): string {
  const node = map.nodes.find((candidate) => candidate.kind === 'validator')
  if (!node) throw new Error('the committed map holds no validator')
  return node.key
}

/** The committed map without `key` and its edges. */
function mapWithout(key: string): Buffer {
  const map = committedMap()
  map.nodes = map.nodes.filter((node) => node.key !== key)
  map.edges = map.edges.filter((edge) => edge.from !== key && edge.to !== key)
  map.header = { ...map.header, nodeCount: map.nodes.length, edgeCount: map.edges.length }
  return gzipSync(JSON.stringify(map))
}

const USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 10, text: 10, reasoning: undefined },
}

/** A model that answers these candidate ids, and counts its calls. */
function answering(ids: string[]) {
  const calls: string[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      calls.push(JSON.stringify(options.prompt))
      return {
        content: [{ type: 'text', text: JSON.stringify({ links: ids.map((id) => ({ id })) }) }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: USAGE,
        warnings: [],
      }
    },
  })
  return { model, calls }
}

function useModel(model: LanguageModel) {
  app.container.swap(LanguageModels, () => {
    const fake = new LanguageModels()
    fake.create = () => model
    return fake
  })
}

async function owner(
  flags: { verdicts?: boolean; design?: boolean; codeMaps?: boolean } = {},
): Promise<{ user: User; project: Project }> {
  const user = await User.create({
    email: `requirement-links-${Math.random().toString(36).slice(2)}@example.com`,
    password: PASSWORD,
  })
  await saveTestLlmKey(user)
  await updateFlag(FeatureFlagKey.CodeMaps, flags.codeMaps === false ? OFF : ON, user)
  await updateFlag(FeatureFlagKey.DesignRecords, flags.design === false ? OFF : ON, user)
  await updateFlag(FeatureFlagKey.RequirementVerdicts, flags.verdicts === false ? OFF : ON, user)
  const project = await Project.create({ userId: user.id, name: 'Coreloom', description: null })
  return { user, project }
}

async function uploaded(
  client: Client,
  user: User,
  projectId: number,
  bytes: Buffer = COMMITTED_MAP,
) {
  const response = await client
    .post(`/projects/${projectId}/code-maps`)
    .headers(json)
    .loginAs(user)
    .file('file', bytes, { filename: 'map.json.gz' })
  response.assertStatus(201)
  return (response.body() as { codeMap: CodeMapOutput }).codeMap
}

async function requirement(
  client: Client,
  user: User,
  projectId: number,
  fields: { category?: string; priority?: string; statement?: string } = {},
): Promise<number> {
  const response = await client
    .post(`/projects/${projectId}/requirements`)
    .headers(json)
    .loginAs(user)
    .json({ category: 'functional', priority: 'must', statement: STATEMENT, ...fields })
  response.assertStatus(201)
  return (response.body() as { requirement: { id: number } }).requirement.id
}

function propose(client: Client, user: User, requirementId: number) {
  return client
    .post(`/requirements/${requirementId}/code-links/proposals`)
    .headers(json)
    .loginAs(user)
    .json({ provider: PROVIDER })
}

function linkByHand(client: Client, user: User, requirementId: number, codeKey: string) {
  return client
    .post(`/requirements/${requirementId}/code-links`)
    .headers(json)
    .loginAs(user)
    .json({ codeKey })
}

async function links(client: Client, user: User, projectId: number) {
  const response = await client
    .get(`/projects/${projectId}/requirement-code-links`)
    .headers(json)
    .loginAs(user)
  response.assertStatus(200)
  return response.body() as RequirementCodeLinksOutput
}

async function reviewKinds(client: Client, user: User, projectId: number) {
  const response = await client
    .get(`/projects/${projectId}/design-review`)
    .headers(json)
    .loginAs(user)
  response.assertStatus(200)
  return (response.body() as { findings: { kind: string; requirementId: number | null }[] })
    .findings
}

test.group('Requirement code links: proposals', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })
  group.each.teardown(() => app.container.restore(LanguageModels))

  test('a proposal stores only nodes of the map: an unknown id is dropped, nothing is logged of the requirement', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    const codeMap = await uploaded(client, user, project.id)
    const requirementId = await requirement(client, user, project.id)
    const { model, calls } = answering(['c1', 'c99999', 'c1', 'not-an-id'])
    useModel(model)

    const logs = captureLogs()
    let response: Awaited<ReturnType<typeof propose>>
    try {
      response = await propose(client, user, requirementId)
    } finally {
      logs.restore()
    }
    response.assertStatus(200)
    const body = response.body() as RequirementLinkProposalOutput
    assert.equal(calls.length, 1)
    assert.equal(body.codeMapId, codeMap.id)
    assert.equal(body.proposed, 1)
    assert.equal(body.dropped, 3)
    assert.lengthOf(body.links, 1)
    const [link] = body.links
    assert.equal(link?.state, 'proposed')
    assert.equal(link?.origin, 'model')
    assert.deepEqual(link?.provider, PROVIDER)
    assert.equal(link?.proposedCommit, codeMap.commitSha)
    assert.isNotNull(link?.node, 'the link names a node of the map')
    // The prompt carried the requirement, never a code key.
    assert.include(calls[0], 'Quorvexa')
    assert.notInclude(calls[0], 'route:apps/api')

    const logged = logs.lines.join('\n')
    assert.include(logged, 'requirement links proposal')
    assert.notInclude(logged, 'Quorvexa')
    assert.notInclude(logged, link?.codeKey ?? '')
  })

  test('a later proposal never changes a confirmed or a dismissed link', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    await uploaded(client, user, project.id)
    const requirementId = await requirement(client, user, project.id)
    useModel(answering(['c1', 'c2', 'c3']).model)
    const first = (
      await propose(client, user, requirementId)
    ).body() as RequirementLinkProposalOutput
    assert.lengthOf(first.links, 3)
    const [kept, dismissed, proposed] = first.links
    if (!kept || !dismissed || !proposed) throw new Error('three links expected')
    await client
      .patch(`/requirement-code-links/${kept.id}`)
      .headers(json)
      .loginAs(user)
      .json({ state: 'confirmed' })
      .then((r) => r.assertStatus(200))
    await client
      .patch(`/requirement-code-links/${dismissed.id}`)
      .headers(json)
      .loginAs(user)
      .json({ state: 'dismissed' })
      .then((r) => r.assertStatus(200))

    // The same candidates in the same order: the same three ids name the same three nodes.
    useModel(answering(['c1', 'c2', 'c3']).model)
    const second = await propose(client, user, requirementId)
    second.assertStatus(200)
    const body = second.body() as RequirementLinkProposalOutput
    assert.equal(body.proposed, 1)
    const states = Object.fromEntries(body.links.map((link) => [link.id, link.state]))
    assert.deepEqual(states, {
      [kept.id]: 'confirmed',
      [dismissed.id]: 'dismissed',
      [proposed.id]: 'proposed',
    })
    assert.equal(
      await RequirementCodeLink.query()
        .where('requirementId', requirementId)
        .then((r) => r.length),
      3,
    )
  })

  test('a proposal answers 409 without a ready map, and 502 with a reason when the provider fails', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    const requirementId = await requirement(client, user, project.id)
    const { model, calls } = answering(['c1'])
    useModel(model)
    const none = await propose(client, user, requirementId)
    none.assertStatus(409)
    assert.equal((none.body() as { error: { code: string } }).error.code, 'no_map')
    assert.equal(calls.length, 0)

    await uploaded(client, user, project.id)
    useModel(failingModel(new Error('provider down')))
    const failed = await propose(client, user, requirementId)
    failed.assertStatus(502)
    assert.properties(failed.body() as object, ['reason'])
    assert.equal(
      await RequirementCodeLink.query()
        .where('requirementId', requirementId)
        .then((r) => r.length),
      0,
    )
  })

  test('an API token reads the links but cannot propose (401)', async ({ client, assert }) => {
    const { user, project } = await owner()
    const requirementId = await requirement(client, user, project.id)
    const token = await client
      .post('/account/api-tokens')
      .headers(json)
      .loginAs(user)
      .json({ name: 'CLI', abilities: ['read'], expiresInDays: 30 })
    token.assertStatus(201)
    const bearer = `Bearer ${(token.body() as CreatedApiTokenOutput).secret}`
    const read = await client
      .get(`/projects/${project.id}/requirement-code-links`)
      .headers({ ...json, authorization: bearer })
    read.assertStatus(200)
    assert.deepEqual((read.body() as RequirementCodeLinksOutput).links, [])
    const write = await client
      .post(`/requirements/${requirementId}/code-links/proposals`)
      .headers({ ...json, authorization: bearer })
      .json({ provider: PROVIDER })
    write.assertStatus(401)
  })
})

test.group('Requirement code links: by hand, orphans and the review', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })

  test('a key that is not a node of the newest map is refused (422)', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    await uploaded(client, user, project.id)
    const requirementId = await requirement(client, user, project.id)
    for (const codeKey of [
      'apps/api/nowhere.ts',
      'module:@adonisjs/core',
      'system:store:postgres',
    ]) {
      const response = await linkByHand(client, user, requirementId, codeKey)
      response.assertStatus(422)
      assert.equal((response.body() as { error: { code: string } }).error.code, 'not_a_node')
    }
    assert.deepEqual((await links(client, user, project.id)).links, [])
  })

  test('a node linked by hand is confirmed; the requirement holds a bounded number of links', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    await uploaded(client, user, project.id)
    const requirementId = await requirement(client, user, project.id)
    const validator = aValidator(committedMap())
    const created = await linkByHand(client, user, requirementId, validator)
    created.assertStatus(201)
    const { link } = created.body() as RequirementCodeLinkSavedOutput
    assert.equal(link.state, 'confirmed')
    assert.equal(link.origin, 'owner')
    assert.equal(link.node?.kind, 'validator')
    assert.isNull(link.provider)

    const files = committedMap()
      .nodes.filter((node) => node.kind === 'file')
      .slice(0, REQUIREMENT_LINK_LIMITS.perRequirement)
    for (const file of files.slice(0, REQUIREMENT_LINK_LIMITS.perRequirement - 1)) {
      ;(await linkByHand(client, user, requirementId, file.key)).assertStatus(201)
    }
    const full = await linkByHand(client, user, requirementId, files.at(-1)?.key ?? '')
    full.assertStatus(409)
    assert.equal((full.body() as { error: { code: string } }).error.code, 'full')
  })

  test('a link is orphaned by a map without its node and back with a map that has it; unlinked_requirement follows', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    await uploaded(client, user, project.id)
    const requirementId = await requirement(client, user, project.id)
    const other = await requirement(client, user, project.id, { priority: 'should' })
    const performance = await requirement(client, user, project.id, { category: 'performance' })
    const unlinked = async () =>
      (await reviewKinds(client, user, project.id))
        .filter((finding) => finding.kind === 'unlinked_requirement')
        .map((finding) => finding.requirementId)

    // Only a `must` functional requirement without a confirmed link.
    assert.deepEqual(await unlinked(), [requirementId])
    assert.notInclude(await unlinked(), other)
    assert.notInclude(await unlinked(), performance)

    const validator = aValidator(committedMap())
    ;(await linkByHand(client, user, requirementId, validator)).assertStatus(201)
    assert.deepEqual(await unlinked(), [])

    await uploaded(client, user, project.id, mapWithout(validator))
    let [link] = (await links(client, user, project.id)).links
    assert.isTrue(link?.orphaned)
    assert.equal(link?.state, 'confirmed', 'the state stays')
    assert.isNull(link?.node, 'the newest map does not hold the node')
    assert.deepEqual(await unlinked(), [requirementId])

    await uploaded(client, user, project.id)
    ;[link] = (await links(client, user, project.id)).links
    assert.isFalse(link?.orphaned)
    assert.equal(link?.node?.kind, 'validator')
    assert.deepEqual(await unlinked(), [])
  })

  test('a decision reads the link again under the lock: a stale copy cannot pass the bound', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    await uploaded(client, user, project.id)
    const requirementId = await requirement(client, user, project.id)
    const files = committedMap()
      .nodes.filter((node) => node.kind === 'file')
      .slice(0, REQUIREMENT_LINK_LIMITS.perRequirement + 1)
    for (const file of files.slice(0, REQUIREMENT_LINK_LIMITS.perRequirement)) {
      ;(await linkByHand(client, user, requirementId, file.key)).assertStatus(201)
    }
    // A copy read while it was confirmed, then dismissed and replaced by another link.
    const stale = await RequirementCodeLink.query()
      .where('requirementId', requirementId)
      .orderBy('id', 'asc')
      .firstOrFail()
    await decideLink(stale, 'dismissed')
    ;(await linkByHand(client, user, requirementId, files.at(-1)?.key ?? '')).assertStatus(201)
    // Confirming the stale copy (which still says "confirmed") must see it dismissed.
    assert.equal(await decideLink(stale, 'confirmed'), 'full')
  })

  test('a dismissed link does not count, and a deleted one is gone', async ({ client, assert }) => {
    const { user, project } = await owner()
    await uploaded(client, user, project.id)
    const requirementId = await requirement(client, user, project.id)
    const created = await linkByHand(client, user, requirementId, aValidator(committedMap()))
    const { link } = created.body() as RequirementCodeLinkSavedOutput
    await client
      .patch(`/requirement-code-links/${link.id}`)
      .headers(json)
      .loginAs(user)
      .json({ state: 'dismissed' })
      .then((r) => r.assertStatus(200))
    const kinds = (await reviewKinds(client, user, project.id)).map((finding) => finding.kind)
    assert.include(kinds, 'unlinked_requirement')

    await client
      .delete(`/requirement-code-links/${link.id}`)
      .loginAs(user)
      .then((r) => r.assertStatus(204))
    assert.deepEqual((await links(client, user, project.id)).links, [])
  })
})

test.group('Requirement code links: flags and ownership', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })

  for (const flag of ['verdicts', 'design', 'codeMaps'] as const) {
    test(`every route answers 404 while ${flag} is off, and the review leaves the finding out`, async ({
      client,
      assert,
    }) => {
      // Requirements need design-records to be written: they are seeded first, then the flag goes.
      const { user, project } = await owner()
      await uploaded(client, user, project.id)
      const requirementId = await requirement(client, user, project.id)
      const created = await linkByHand(client, user, requirementId, aValidator(committedMap()))
      const { link } = created.body() as RequirementCodeLinkSavedOutput
      const key = {
        verdicts: FeatureFlagKey.RequirementVerdicts,
        design: FeatureFlagKey.DesignRecords,
        codeMaps: FeatureFlagKey.CodeMaps,
      }[flag]
      await updateFlag(key, OFF, user)

      const responses = [
        await client
          .get(`/projects/${project.id}/requirement-code-links`)
          .headers(json)
          .loginAs(user),
        await propose(client, user, requirementId),
        await linkByHand(client, user, requirementId, link.codeKey),
        await client
          .patch(`/requirement-code-links/${link.id}`)
          .headers(json)
          .loginAs(user)
          .json({ state: 'dismissed' }),
        await client.delete(`/requirement-code-links/${link.id}`).headers(json).loginAs(user),
      ]
      for (const response of responses) response.assertStatus(404)
      if (flag !== 'design') {
        const kinds = (await reviewKinds(client, user, project.id)).map((finding) => finding.kind)
        assert.notInclude(kinds, 'unlinked_requirement')
      }
    })
  }

  test("another account's project, requirement and link read 404", async ({ client }) => {
    const { user, project } = await owner()
    await uploaded(client, user, project.id)
    const requirementId = await requirement(client, user, project.id)
    const created = await linkByHand(client, user, requirementId, aValidator(committedMap()))
    const { link } = created.body() as RequirementCodeLinkSavedOutput
    const stranger = await User.create({
      email: `stranger-${Math.random().toString(36).slice(2)}@example.com`,
      password: PASSWORD,
    })

    const responses = [
      await client
        .get(`/projects/${project.id}/requirement-code-links`)
        .headers(json)
        .loginAs(stranger),
      await propose(client, stranger, requirementId),
      await linkByHand(client, stranger, requirementId, link.codeKey),
      await client
        .patch(`/requirement-code-links/${link.id}`)
        .headers(json)
        .loginAs(stranger)
        .json({ state: 'dismissed' }),
      await client.delete(`/requirement-code-links/${link.id}`).headers(json).loginAs(stranger),
    ]
    for (const response of responses) response.assertStatus(404)
  })
})
