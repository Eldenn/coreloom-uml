import { readFileSync } from 'node:fs'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { DateTime } from 'luxon'
import type { CreatedApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'
import type { CodeMapOutput } from '#app/code-maps/validators/code-maps-output'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import Project from '#app/projects/models/project'
import RequirementVerdict from '#app/requirement-verdicts/models/requirement-verdict'
import type { RequirementStatusOutput } from '#app/requirement-verdicts/validators/requirement-status-output'
import Requirement from '#app/requirements/models/requirement'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 100, rules: [] }
const COMMIT = '0123456789abcdef0123456789abcdef01234567'
const COMMITTED_MAP = readFileSync(
  app.makePath('../../packages/codemap/fixtures/coreloom-uml-map.json.gz'),
)

type Flags = { verdicts?: boolean; design?: boolean; codeMaps?: boolean }

async function owner(flags: Flags = {}) {
  const user = await User.create({
    email: `requirement-status-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  await updateFlag(FeatureFlagKey.CodeMaps, flags.codeMaps === false ? OFF : ON, user)
  await updateFlag(FeatureFlagKey.DesignRecords, flags.design === false ? OFF : ON, user)
  await updateFlag(FeatureFlagKey.RequirementVerdicts, flags.verdicts === false ? OFF : ON, user)
  const project = await Project.create({ userId: user.id, name: 'Coreloom', description: null })
  return { user, project }
}

async function bearer(client: Client, user: User, abilities: string[]) {
  const response = await client
    .post('/account/api-tokens')
    .headers(json)
    .loginAs(user)
    .json({ name: 'CI', abilities, expiresInDays: 30 })
  response.assertStatus(201)
  return { ...json, authorization: `Bearer ${(response.body() as CreatedApiTokenOutput).secret}` }
}

function requirement(project: Project, fields: Partial<Requirement> = {}) {
  return Requirement.create({
    projectId: project.id,
    userId: project.userId,
    category: 'functional',
    priority: 'must',
    statement: 'An owner uploads code maps to their projects.',
    measure: null,
    ...fields,
  })
}

function verdict(
  project: Project,
  requirementId: number,
  fields: Partial<RequirementVerdict> = {},
) {
  return RequirementVerdict.create({
    projectId: project.id,
    userId: project.userId,
    requirementId,
    reviewId: null,
    codeMapId: null,
    repositoryUrl: 'https://github.com/acme/shop',
    commit: COMMIT,
    verdict: 'met',
    comment: 'The upload route checks the owner.',
    missing: [],
    evidence: [{ path: 'apps/api/start/routes.ts', fromLine: 10, toLine: 12 }],
    readNodes: [],
    providerKind: 'mistral',
    providerModel: 'mistral-small-latest',
    resolution: 'open',
    staleAt: null,
    ...fields,
  })
}

test.group('Requirement status', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })

  test('answers each requirement with its latest verdict, musts first, to a read key', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    const should = await requirement(project, { priority: 'should', statement: 'Should hold.' })
    const met = await requirement(project, { measure: 'Under one second.' })
    const stale = await requirement(project, { category: 'security' })
    const none = await requirement(project)
    const dismissed = await requirement(project)
    await verdict(project, met.id)
    await verdict(project, stale.id, { verdict: 'not_met', staleAt: DateTime.now() })
    await verdict(project, dismissed.id, { verdict: 'partial', resolution: 'dismissed' })
    await verdict(project, should.id, { verdict: 'undecidable', evidence: [] })
    const headers = await bearer(client, user, ['read'])

    const response = await client
      .get(`/projects/${project.id}/requirements/status`)
      .headers(headers)

    response.assertStatus(200)
    const body = response.body() as RequirementStatusOutput
    assert.deepEqual(body.project, { id: project.id })
    assert.deepEqual(
      body.requirements.map((item) => item.id),
      [met.id, stale.id, none.id, dismissed.id, should.id],
    )
    const [first, second, third, fourth] = body.requirements
    assert.deepInclude(first, {
      statement: met.statement,
      measure: 'Under one second.',
      category: 'functional',
      priority: 'must',
    })
    assert.deepInclude(first?.verdict, {
      verdict: 'met',
      commit: COMMIT,
      stale: false,
      resolution: 'open',
      provider: { kind: 'mistral', model: 'mistral-small-latest' },
    })
    assert.deepEqual(first?.verdict?.evidence, [
      {
        path: 'apps/api/start/routes.ts',
        fromLine: 10,
        toLine: 12,
        url: `https://github.com/acme/shop/blob/${COMMIT}/apps/api/start/routes.ts#L10-L12`,
      },
    ])
    assert.equal(second?.verdict?.verdict, 'not_met')
    assert.isTrue(second?.verdict?.stale)
    assert.isNull(third?.verdict)
    assert.equal(fourth?.verdict?.resolution, 'dismissed')
    assert.deepEqual(body.counts, {
      requirements: 5,
      verdicts: { met: 1, partial: 1, not_met: 1, undecidable: 1 },
      noVerdict: 1,
      stale: 1,
      dismissed: 1,
    })
    // The session reads the same answer.
    const session = await client
      .get(`/projects/${project.id}/requirements/status`)
      .headers(json)
      .loginAs(user)
    session.assertStatus(200)
    assert.deepEqual(session.body(), body)
  })

  test('answers 404 while any of its three flags is off', async ({ client }) => {
    for (const flags of [{ verdicts: false }, { design: false }, { codeMaps: false }]) {
      const { user, project } = await owner(flags)
      ;(
        await client.get(`/projects/${project.id}/requirements/status`).headers(json).loginAs(user)
      ).assertStatus(404)
    }
  })

  test('reads another account’s project as 404, and refuses a key without read', async ({
    client,
  }) => {
    const { project } = await owner()
    const other = await owner()
    ;(
      await client
        .get(`/projects/${project.id}/requirements/status`)
        .headers(await bearer(client, other.user, ['read']))
    ).assertStatus(404)
    ;(
      await client
        .get(`/projects/${other.project.id}/requirements/status`)
        .headers(await bearer(client, other.user, ['write']))
    ).assertStatus(403)
    ;(await client.get(`/projects/${project.id}/requirements/status`).headers(json)).assertStatus(
      401,
    )
  })

  test('reads a project with no requirement as empty, and computes nothing on a map', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner()
    const uploaded = await client
      .post(`/projects/${project.id}/code-maps`)
      .headers(json)
      .loginAs(user)
      .file('file', COMMITTED_MAP, { filename: 'map.json.gz' })
    uploaded.assertStatus(201)
    assert.exists((uploaded.body() as { codeMap: CodeMapOutput }).codeMap.id)

    const response = await client
      .get(`/projects/${project.id}/requirements/status`)
      .headers(json)
      .loginAs(user)

    response.assertStatus(200)
    assert.deepEqual((response.body() as RequirementStatusOutput).requirements, [])
    assert.lengthOf(await RequirementVerdict.query().where('projectId', project.id), 0)
  })
})
