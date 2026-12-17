import { readFileSync } from 'node:fs'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import type { CreatedApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'
import { CodeTextKind, CodeTextOrigin } from '#app/code-graphs/constants/code-graph-texts'
import CodeGraphText from '#app/code-graphs/models/code-graph-text'
import type { CodeGraphTextsOutput } from '#app/code-graphs/validators/code-graph-texts-output'
import type { CodeMapOutput } from '#app/code-maps/validators/code-maps-output'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 100, rules: [] }
const PASSWORD = 'a-very-strong-passphrase'
const COMMITTED_MAP = readFileSync(
  app.makePath('../../packages/codemap/fixtures/coreloom-uml-map.json.gz'),
)
const CODE_MAPS = 'domain:apps/api/app/code-maps'

async function setup() {
  const user = await User.create({
    email: `code-graph-texts-${Math.random().toString(36).slice(2)}@example.com`,
    password: PASSWORD,
  })
  await updateFlag(FeatureFlagKey.CodeMaps, ON, user)
  await updateFlag(FeatureFlagKey.CodeGraph, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Coreloom', description: null })
  return { user, project }
}

async function uploaded(client: Client, user: User, projectId: number) {
  const response = await client
    .post(`/projects/${projectId}/code-maps`)
    .headers(json)
    .loginAs(user)
    .file('file', COMMITTED_MAP, { filename: 'map.json.gz' })
  response.assertStatus(201)
  return (response.body() as { codeMap: CodeMapOutput }).codeMap
}

/** An `Authorization` header for a new API token of `user` with these abilities. */
async function bearer(client: Client, user: User, abilities: string[]): Promise<string> {
  const token = await client
    .post('/account/api-tokens')
    .headers(json)
    .loginAs(user)
    .json({ name: 'CLI', abilities, expiresInDays: 30 })
  token.assertStatus(201)
  return `Bearer ${(token.body() as CreatedApiTokenOutput).secret}`
}

test.group('Code graph texts: reading', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })

  test('list no text and every module and process as missing at first', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)

    const response = await client.get(`/code-maps/${codeMap.id}/graph/texts`).loginAs(user)
    response.assertStatus(200)
    const body = response.body() as CodeGraphTextsOutput
    assert.deepEqual(body.texts, [])
    assert.include(body.missing.modules, CODE_MAPS)
    assert.include(body.missing.processes, 'route:apps/api POST /projects/:id/code-maps')
  })

  test('list a text of the project, stale once its structure differs', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    const text = await CodeGraphText.create({
      projectId: project.id,
      userId: user.id,
      codeKey: CODE_MAPS,
      kind: CodeTextKind.Module,
      name: 'Code maps',
      sentence: 'Stores the maps of the code.',
      origin: CodeTextOrigin.Owner,
      fingerprint: '0000000000000000',
      providerKind: null,
      providerModel: null,
    })
    await CodeGraphText.create({
      projectId: project.id,
      userId: user.id,
      codeKey: 'domain:apps/api/app/gone',
      kind: CodeTextKind.Module,
      name: 'Gone',
      sentence: 'A module the graph no longer holds.',
      origin: CodeTextOrigin.Owner,
      fingerprint: '0000000000000000',
      providerKind: null,
      providerModel: null,
    })

    const body = (await client.get(`/code-maps/${codeMap.id}/graph/texts`).loginAs(user)).body()
    const { texts, missing } = body as CodeGraphTextsOutput
    assert.lengthOf(texts, 1)
    assert.containsSubset(texts[0], {
      id: text.id,
      kind: 'module',
      key: CODE_MAPS,
      name: 'Code maps',
      origin: 'owner',
      stale: true,
      provider: null,
      element: null,
    })
    assert.notInclude(missing.modules, CODE_MAPS)
  })

  test('are read with an API token holding read', async ({ client }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    const authorization = await bearer(client, user, ['read'])

    const response = await client
      .get(`/code-maps/${codeMap.id}/graph/texts`)
      .headers({ ...json, authorization })
    response.assertStatus(200)
  })

  test("are 404 while a flag is off, and for another account's map", async ({ client }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    const other = await User.create({
      email: `other-${Date.now()}@example.com`,
      password: PASSWORD,
    })
    await updateFlag(FeatureFlagKey.CodeMaps, ON, other)
    await updateFlag(FeatureFlagKey.CodeGraph, ON, other)
    ;(await client.get(`/code-maps/${codeMap.id}/graph/texts`).loginAs(other)).assertStatus(404)

    await updateFlag(FeatureFlagKey.CodeGraph, OFF, user)
    ;(await client.get(`/code-maps/${codeMap.id}/graph/texts`).loginAs(user)).assertStatus(404)
    await updateFlag(FeatureFlagKey.CodeGraph, ON, user)
    await updateFlag(FeatureFlagKey.CodeMaps, OFF, user)
    ;(await client.get(`/code-maps/${codeMap.id}/graph/texts`).loginAs(user)).assertStatus(404)
  })
})
