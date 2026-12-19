import { readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import {
  ARCHITECTURE_GRAPH_LIMITS,
  ARCHITECTURE_GRAPH_VERSION,
  type ArchitectureGraph,
  buildArchitectureGraph,
  type CodeMap as CodeMapValue,
  parseArchitectureGraph,
  parseCodeMap,
  STEP_ORDER,
  textSubjects,
} from '@coreloom-uml/codemap'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import type { LanguageModel } from '@coreloom-uml/llm'
import { failingModel, MockLanguageModelV4 } from '@coreloom-uml/llm/testing'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import type { CreatedApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'
import {
  CODE_TEXT_LIMITS,
  CodeTextKind,
  CodeTextOrigin,
} from '#app/code-graphs/constants/code-graph-texts'
import CodeGraphText from '#app/code-graphs/models/code-graph-text'
import { storeModelTexts } from '#app/code-graphs/services/code-graph-text-writes'
import type {
  CodeGraphTextsOutput,
  CodeGraphTextsWrittenOutput,
  CodeGraphTextUpdatedOutput,
} from '#app/code-graphs/validators/code-graph-texts-output'
import CodeMap from '#app/code-maps/models/code-map'
import type { CodeMapOutput } from '#app/code-maps/validators/code-maps-output'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import LanguageModels from '#app/llm/services/language-models'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { captureLogs } from '#tests/helpers/leaks'
import { saveTestLlmKey, TEST_LLM_KEY } from '#tests/helpers/llm-key'

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 100, rules: [] }
const PASSWORD = 'a-very-strong-passphrase'
const PROVIDER = { kind: 'mistral', model: 'mistral-small-latest' } as const
const COMMITTED_MAP = readFileSync(
  app.makePath('../../packages/codemap/fixtures/coreloom-uml-map.json.gz'),
)
const CODE_MAPS = 'domain:apps/api/app/code-maps'
const PROJECTS = 'domain:apps/api/app/projects'
const POST_MAP = 'route:apps/api POST /projects/:id/code-maps'
/** What the fake model writes: unique words, to look for in the logs. */
const MARK = 'Zanzibar-quokka'

/** The fixture map with one more route served by the code maps controller: only `code-maps` changes. */
function mapWithOneMoreRoute(): Buffer {
  const map = JSON.parse(gunzipSync(COMMITTED_MAP).toString('utf8')) as CodeMapValue
  const route = 'route:apps/api GET /code-maps/:id/extra'
  map.nodes.push({
    key: route,
    name: 'GET /code-maps/:id/extra',
    path: 'apps/api/start/routes.ts',
    line: 1,
    kind: 'route',
    route: { method: 'GET', path: '/code-maps/:id/extra' },
  })
  map.edges.push({
    from: 'apps/api/app/code-maps/controllers/code-maps-controller.ts#CodeMapsController.show',
    to: route,
    kind: 'serves',
    confidence: 'extracted',
  })
  map.header = { ...map.header, nodeCount: map.nodes.length, edgeCount: map.edges.length }
  return gzipSync(JSON.stringify(map))
}

/**
 * A model that answers every module and process of its prompt by id, and counts what each call
 * asked.
 */
function describingModel() {
  const calls: { modules: number; processes: number }[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      const prompt = JSON.stringify(options.prompt)
      const ids = (letter: 'm' | 'p') =>
        [...prompt.matchAll(new RegExp(`id=\\\\"(${letter}\\d+)\\\\"`, 'g'))].map((m) => m[1] ?? '')
      const modules = ids('m')
      const processes = ids('p')
      calls.push({ modules: modules.length, processes: processes.length })
      const text = (id: string) => ({
        id,
        name: `${MARK} ${id}`,
        sentence: `The ${MARK} part ${id} of the system.`,
      })
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ modules: modules.map(text), processes: processes.map(text) }),
          },
        ],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 10, text: 10, reasoning: undefined },
        },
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

async function setup() {
  const user = await User.create({
    email: `code-graph-texts-${Math.random().toString(36).slice(2)}@example.com`,
    password: PASSWORD,
  })
  await saveTestLlmKey(user)
  await updateFlag(FeatureFlagKey.CodeMaps, ON, user)
  await updateFlag(FeatureFlagKey.CodeGraph, ON, user)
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

async function texts(client: Client, user: User, codeMapId: number) {
  const response = await client.get(`/code-maps/${codeMapId}/graph/texts`).loginAs(user)
  response.assertStatus(200)
  return response.body() as CodeGraphTextsOutput
}

function pass(
  client: Client,
  user: User,
  codeMapId: number,
  keys: { modules?: string[]; processes?: string[] },
) {
  return client
    .post(`/code-maps/${codeMapId}/graph/texts`)
    .headers(json)
    .loginAs(user)
    .json({ provider: PROVIDER, locale: 'en', ...keys })
}

/** Passes over every module of the map, one batch of `modulesPerRequest` at a time. */
async function passOnEveryModule(client: Client, user: User, codeMapId: number) {
  const { missing } = await texts(client, user, codeMapId)
  const keys = missing.modules
  for (let start = 0; start < keys.length; start += CODE_TEXT_LIMITS.modulesPerRequest) {
    const batch = keys.slice(start, start + CODE_TEXT_LIMITS.modulesPerRequest)
    ;(await pass(client, user, codeMapId, { modules: batch })).assertStatus(200)
  }
  return keys
}

/** A model's text for every module of the committed map, as a pass stores it. Answers the keys. */
async function seedModuleTexts(projectId: number, userId: number): Promise<string[]> {
  const parsed = parseCodeMap(JSON.parse(gunzipSync(COMMITTED_MAP).toString('utf8')))
  if (!parsed.ok) throw new Error('the committed map no longer reads')
  const { modules } = textSubjects(buildArchitectureGraph(parsed.map))
  await CodeGraphText.createMany(
    modules.map((subject) => ({
      projectId,
      userId,
      codeKey: subject.key,
      kind: CodeTextKind.Module,
      name: `${MARK} seed`,
      sentence: `The ${MARK} seed.`,
      origin: CodeTextOrigin.Model,
      fingerprint: subject.fingerprint,
      providerKind: PROVIDER.kind,
      providerModel: PROVIDER.model,
    })),
  )
  return modules.map((subject) => subject.key)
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

    const body = await texts(client, user, codeMap.id)
    assert.deepEqual(body.texts, [])
    assert.include(body.missing.modules, CODE_MAPS)
    assert.include(body.missing.processes, POST_MAP)
  })

  test('list a text of the project; only a text of the model can be stale', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    const owned = {
      projectId: project.id,
      userId: user.id,
      providerKind: null,
      providerModel: null,
    }
    const text = await CodeGraphText.create({
      ...owned,
      codeKey: CODE_MAPS,
      kind: CodeTextKind.Module,
      name: 'Code maps',
      sentence: 'Stores the maps of the code.',
      origin: CodeTextOrigin.Owner,
      fingerprint: '0000000000000000',
    })
    const byModel = await CodeGraphText.create({
      ...owned,
      codeKey: PROJECTS,
      kind: CodeTextKind.Module,
      name: 'Projects',
      sentence: 'Groups the work.',
      origin: CodeTextOrigin.Model,
      fingerprint: '0000000000000000',
      providerKind: PROVIDER.kind,
      providerModel: PROVIDER.model,
    })
    await CodeGraphText.create({
      ...owned,
      codeKey: 'domain:apps/api/app/gone',
      kind: CodeTextKind.Module,
      name: 'Gone',
      sentence: 'A module the graph no longer holds.',
      origin: CodeTextOrigin.Owner,
      fingerprint: '0000000000000000',
    })

    const body = await texts(client, user, codeMap.id)
    assert.lengthOf(body.texts, 2)
    assert.containsSubset(
      body.texts.find((item) => item.id === text.id),
      {
        kind: 'module',
        key: CODE_MAPS,
        name: 'Code maps',
        origin: 'owner',
        stale: false,
        provider: null,
      },
    )
    assert.notProperty(body.texts[0], 'element')
    assert.containsSubset(
      body.texts.find((item) => item.id === byModel.id),
      { origin: 'model', stale: true },
    )
    assert.notInclude(body.missing.modules, CODE_MAPS)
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

test.group('Code graph texts: written by the owner model', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })
  group.each.teardown(() => app.container.restore(LanguageModels))

  test('a pass writes a name and a sentence for every module, batch by batch, logging no text', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    const { model, calls } = describingModel()
    useModel(model)
    const logs = captureLogs()

    const modules = await passOnEveryModule(client, user, codeMap.id)
    logs.restore()

    assert.isAbove(modules.length, CODE_TEXT_LIMITS.modulesPerRequest)
    const body = await texts(client, user, codeMap.id)
    assert.deepEqual(body.missing.modules, [])
    const written = body.texts.filter((text) => text.kind === 'module')
    assert.lengthOf(written, modules.length)
    for (const text of written) {
      assert.match(text.name, new RegExp(`^${MARK} m\\d+$`))
      assert.match(text.sentence, new RegExp(`^The ${MARK} part m\\d+ of the system\\.$`))
      assert.deepEqual(text.provider, PROVIDER)
      assert.isFalse(text.stale)
      assert.equal(text.origin, 'model')
    }
    assert.isTrue(calls.every((call) => call.modules <= CODE_TEXT_LIMITS.modulesPerRequest))
    assert.lengthOf(calls, Math.ceil(modules.length / CODE_TEXT_LIMITS.modulesPerRequest))

    const logged = logs.lines.join('\n')
    assert.include(logged, 'code graph texts')
    assert.notInclude(logged, MARK)
    assert.notInclude(logged, CODE_MAPS)
    assert.notInclude(logged, 'code-maps-controller')
    assert.notInclude(logged, TEST_LLM_KEY)
  })

  test('writes the processes asked, and never a key the graph does not hold', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    const { model, calls } = describingModel()
    useModel(model)

    const response = await pass(client, user, codeMap.id, {
      processes: [POST_MAP, 'route:apps/api GET /nowhere'],
    })
    response.assertStatus(200)
    const body = response.body() as CodeGraphTextsWrittenOutput
    assert.deepEqual(
      body.written.map((text) => [text.kind, text.key]),
      [['process', POST_MAP]],
    )
    assert.equal(body.skipped, 1)
    assert.deepEqual(calls, [{ modules: 0, processes: 1 }])
  })

  test('a second map changing one module makes only it stale, and a pass rewrites only it', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const first = await uploaded(client, user, project.id)
    // The first texts are stored as a pass would store them, so that the test makes one round of
    // calls only (`llmThrottle` allows ten a minute).
    const modules = await seedModuleTexts(project.id, user.id)
    const before = new Map(
      (await texts(client, user, first.id)).texts.map((text) => [text.key, text.updatedAt]),
    )
    assert.lengthOf(before, modules.length)
    assert.isTrue((await texts(client, user, first.id)).texts.every((text) => !text.stale))

    const second = await uploaded(client, user, project.id, mapWithOneMoreRoute())
    const stale = (await texts(client, user, second.id)).texts.filter((text) => text.stale)
    assert.deepEqual(
      stale.map((text) => text.key),
      [CODE_MAPS],
    )

    const { model, calls } = describingModel()
    useModel(model)
    for (let start = 0; start < modules.length; start += CODE_TEXT_LIMITS.modulesPerRequest) {
      const batch = modules.slice(start, start + CODE_TEXT_LIMITS.modulesPerRequest)
      ;(await pass(client, user, second.id, { modules: batch })).assertStatus(200)
    }
    assert.deepEqual(calls, [{ modules: 1, processes: 0 }])
    const after = await texts(client, user, second.id)
    assert.isTrue(after.texts.every((text) => !text.stale))
    for (const text of after.texts) {
      if (text.key === CODE_MAPS) assert.notEqual(text.updatedAt, before.get(text.key))
      else assert.equal(text.updatedAt, before.get(text.key))
    }
  })

  test("an owner's edit survives a new pass, stale or not", async ({ client, assert }) => {
    const { user, project } = await setup()
    const first = await uploaded(client, user, project.id)
    useModel(describingModel().model)
    ;(await pass(client, user, first.id, { modules: [CODE_MAPS, PROJECTS] })).assertStatus(200)
    const text = (await texts(client, user, first.id)).texts.find((t) => t.key === CODE_MAPS)
    if (!text) throw new Error('no text written')

    const edited = await client
      .patch(`/code-graph-texts/${text.id}`)
      .headers(json)
      .loginAs(user)
      .json({ name: 'Code maps', sentence: 'Keeps the maps of the code of each project.' })
    edited.assertStatus(200)
    assert.containsSubset((edited.body() as CodeGraphTextUpdatedOutput).text, {
      name: 'Code maps',
      origin: 'owner',
      provider: null,
    })

    const second = await uploaded(client, user, project.id, mapWithOneMoreRoute())
    const { model, calls } = describingModel()
    useModel(model)
    const again = await pass(client, user, second.id, { modules: [CODE_MAPS, PROJECTS] })
    again.assertStatus(200)
    assert.deepEqual((again.body() as CodeGraphTextsWrittenOutput).written, [])
    assert.deepEqual(calls, [])

    const kept = await CodeGraphText.findOrFail(text.id)
    assert.equal(kept.name, 'Code maps')
    assert.equal(kept.sentence, 'Keeps the maps of the code of each project.')
    assert.equal(kept.origin, CodeTextOrigin.Owner)
  })

  test('a provider failure answers 502 with its reason and writes nothing', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    useModel(failingModel(new Error(`boom ${TEST_LLM_KEY}`)))
    const logs = captureLogs()

    const response = await pass(client, user, codeMap.id, { modules: [CODE_MAPS] })
    logs.restore()

    response.assertStatus(502)
    assert.isString(response.body().reason)
    assert.notInclude(JSON.stringify(response.body()), TEST_LLM_KEY)
    assert.notInclude(logs.lines.join('\n'), TEST_LLM_KEY)
    assert.lengthOf(await CodeGraphText.query().where('projectId', project.id), 0)
  })

  test('without a saved key or subscription, it is refused as the design review refuses it', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    const { model, calls } = describingModel()
    useModel(model)

    const response = await client
      .post(`/code-maps/${codeMap.id}/graph/texts`)
      .headers(json)
      .loginAs(user)
      .json({ provider: { kind: 'anthropic', model: 'claude-sonnet' }, modules: [CODE_MAPS] })
    response.assertStatus(422)
    assert.deepEqual(calls, [])
  })

  test('refuses an empty batch and a batch past its bounds', async ({ client }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    ;(await pass(client, user, codeMap.id, {})).assertStatus(422)
    const tooMany = Array.from(
      { length: CODE_TEXT_LIMITS.modulesPerRequest + 1 },
      (_, i) => `domain:${i}`,
    )
    ;(await pass(client, user, codeMap.id, { modules: tooMany })).assertStatus(422)
    ;(await pass(client, user, codeMap.id, { modules: [CODE_MAPS, CODE_MAPS] })).assertStatus(422)
  })

  test('are 404 while a flag is off, or for what is not yours; an API token is refused', async ({
    client,
  }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    useModel(describingModel().model)
    ;(await pass(client, user, codeMap.id, { modules: [CODE_MAPS] })).assertStatus(200)
    const text = await CodeGraphText.query().where('projectId', project.id).firstOrFail()
    const edit = { name: 'Mine' }

    const other = await User.create({
      email: `intruder-${Date.now()}@example.com`,
      password: PASSWORD,
    })
    await saveTestLlmKey(other)
    await updateFlag(FeatureFlagKey.CodeMaps, ON, other)
    await updateFlag(FeatureFlagKey.CodeGraph, ON, other)
    ;(await pass(client, other, codeMap.id, { modules: [CODE_MAPS] })).assertStatus(404)
    ;(
      await client.patch(`/code-graph-texts/${text.id}`).headers(json).loginAs(other).json(edit)
    ).assertStatus(404)

    const authorization = await bearer(client, user, ['read', 'write'])
    ;(
      await client
        .post(`/code-maps/${codeMap.id}/graph/texts`)
        .headers({ ...json, authorization })
        .json({ provider: PROVIDER, modules: [CODE_MAPS] })
    ).assertStatus(401)
    ;(
      await client
        .patch(`/code-graph-texts/${text.id}`)
        .headers({ ...json, authorization })
        .json(edit)
    ).assertStatus(401)

    for (const flag of [FeatureFlagKey.CodeGraph, FeatureFlagKey.CodeMaps]) {
      await updateFlag(flag, OFF, user)
      ;(await pass(client, user, codeMap.id, { modules: [CODE_MAPS] })).assertStatus(404)
      ;(
        await client.patch(`/code-graph-texts/${text.id}`).headers(json).loginAs(user).json(edit)
      ).assertStatus(404)
      await updateFlag(flag, ON, user)
    }
  })
})

test.group('Code graph texts: review round', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })
  group.each.teardown(() => app.container.restore(LanguageModels))

  test("the database never replaces an owner's text, whatever the caller passes", async ({
    assert,
  }) => {
    const { user, project } = await setup()
    const row = await CodeGraphText.create({
      projectId: project.id,
      userId: user.id,
      codeKey: CODE_MAPS,
      kind: CodeTextKind.Module,
      name: 'Code maps',
      sentence: 'Mine.',
      origin: CodeTextOrigin.Owner,
      fingerprint: '0000000000000000',
      providerKind: null,
      providerModel: null,
    })

    const written = await storeModelTexts(
      { projectId: project.id, userId: user.id },
      {
        [CodeTextKind.Module]: [{ key: CODE_MAPS, name: 'By the model', sentence: 'Theirs.' }],
        [CodeTextKind.Process]: [],
      },
      {
        [CodeTextKind.Module]: new Map([[CODE_MAPS, '1111111111111111']]),
        [CodeTextKind.Process]: new Map(),
      },
      PROVIDER,
    )

    assert.deepEqual(written, [])
    const kept = await CodeGraphText.findOrFail(row.id)
    assert.containsSubset(kept.serialize(), {
      name: 'Code maps',
      sentence: 'Mine.',
      origin: CodeTextOrigin.Owner,
      fingerprint: '0000000000000000',
      providerKind: null,
    })
  })

  test('a pass is refused on a map that is not the newest ready one; reading is not', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const older = await uploaded(client, user, project.id)
    const newer = await uploaded(client, user, project.id, mapWithOneMoreRoute())
    const { model, calls } = describingModel()
    useModel(model)

    const refused = await pass(client, user, older.id, { modules: [CODE_MAPS] })
    refused.assertStatus(409)
    assert.containsSubset(refused.body(), {
      error: { code: 'not_latest_map', latestCodeMapId: newer.id },
    })
    assert.deepEqual(calls, [])
    ;(await client.get(`/code-maps/${older.id}/graph/texts`).loginAs(user)).assertStatus(200)
    ;(await pass(client, user, newer.id, { modules: [CODE_MAPS] })).assertStatus(200)
  })

  test("the owner's text is one line without control or format characters", async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const text = await CodeGraphText.create({
      projectId: project.id,
      userId: user.id,
      codeKey: CODE_MAPS,
      kind: CodeTextKind.Module,
      name: 'Code maps',
      sentence: 'Stores the maps.',
      origin: CodeTextOrigin.Model,
      fingerprint: '0000000000000000',
      providerKind: PROVIDER.kind,
      providerModel: PROVIDER.model,
    })
    const patch = (body: Record<string, string>) =>
      client.patch(`/code-graph-texts/${text.id}`).headers(json).loginAs(user).json(body)

    const edited = await patch({
      name: 'Code\u0000maps\u202E',
      sentence: 'Keeps\nthe\u0085maps\u200Bof the code.',
    })
    edited.assertStatus(200)
    assert.containsSubset((edited.body() as CodeGraphTextUpdatedOutput).text, {
      name: 'Code maps',
      sentence: 'Keeps the maps of the code.',
    })
    ;(await patch({ name: '\u0000\u200B' })).assertStatus(422)
    assert.equal((await CodeGraphText.findOrFail(text.id)).name, 'Code maps')
  })

  test('a text belongs to whoever owns its project', async ({ client }) => {
    const { user, project } = await setup()
    const other = await User.create({
      email: `author-${Date.now()}@example.com`,
      password: PASSWORD,
    })
    await updateFlag(FeatureFlagKey.CodeMaps, ON, other)
    await updateFlag(FeatureFlagKey.CodeGraph, ON, other)
    // A row whose author column names another account: the project's owner decides.
    const text = await CodeGraphText.create({
      projectId: project.id,
      userId: other.id,
      codeKey: CODE_MAPS,
      kind: CodeTextKind.Module,
      name: 'Code maps',
      sentence: 'Stores the maps.',
      origin: CodeTextOrigin.Model,
      fingerprint: '0000000000000000',
      providerKind: null,
      providerModel: null,
    })
    const patch = (who: User) =>
      client.patch(`/code-graph-texts/${text.id}`).headers(json).loginAs(who).json({ name: 'X' })

    ;(await patch(other)).assertStatus(404)
    ;(await patch(user)).assertStatus(200)
  })
})

/** Within what the proxy allows one request (100 s): the model's call has 80 s of it. */
const AT_LIMITS_BUDGET_MS = { read: 10_000, preamble: 10_000 }

/**
 * A graph at `ARCHITECTURE_GRAPH_LIMITS`: 2,000 modules, 18,000 entities, 60,000 edges and 5,000
 * processes of 60 steps each.
 */
function graphAtLimits(): ArchitectureGraph {
  const modules = ARCHITECTURE_GRAPH_LIMITS.nodes / 10 - 1
  const domain = (index: number) => `domain:apps/x/app/m${index}`
  const nodes: ArchitectureGraph['nodes'] = [{ key: 'app:apps/x', kind: 'application', name: 'x' }]
  for (let index = 0; index < modules; index += 1) {
    nodes.push({
      key: domain(index),
      kind: 'domain',
      name: `m${index}`,
      parent: 'app:apps/x',
      path: `apps/x/app/m${index}`,
      counts: { files: 10, routes: 3, jobs: 1, processes: 3, entities: 9 },
    })
  }
  for (let index = 0; nodes.length < ARCHITECTURE_GRAPH_LIMITS.nodes; index += 1) {
    nodes.push({
      key: `table:apps/x t${index}`,
      kind: 'entity',
      name: `t${index}`,
      parent: domain(index % modules),
      fields: Array.from({ length: 10 }, (_, field) => ({
        key: `column:apps/x t${index}.column_${field}`,
        name: `column_${field}`,
        type: 'integer',
      })),
    })
  }
  const edges: ArchitectureGraph['edges'] = []
  for (let index = 0; index < modules; index += 1) {
    for (let step = 1; step <= 30 && edges.length < ARCHITECTURE_GRAPH_LIMITS.edges; step += 1) {
      edges.push({
        from: domain(index),
        to: domain((index + step) % modules),
        kind: 'depends',
        count: step,
      })
    }
  }
  const processes: ArchitectureGraph['processes'] = Array.from(
    { length: ARCHITECTURE_GRAPH_LIMITS.processes },
    (_, index) => ({
      key: `route:apps/x GET /p${index}`,
      kind: 'route',
      name: `GET /p${index}`,
      parent: domain(index % modules),
      route: { method: 'GET', path: `/p${index}` },
      stepOrder: STEP_ORDER,
      steps: Array.from({ length: ARCHITECTURE_GRAPH_LIMITS.steps }, (__, step) => ({
        key: `apps/x/app/f${index}.ts#F${index}.s${step}`,
        name: `F${index}.s${step}`,
        depth: step === 0 ? 0 : 1,
        path: `apps/x/app/f${index}.ts`,
      })),
    }),
  )
  return { version: ARCHITECTURE_GRAPH_VERSION, nodes, edges, processes }
}

test.group('Code graph texts: at the graph limits', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })
  group.each.teardown(() => app.container.restore(LanguageModels))

  test('reading the texts and the preamble of a pass stay within budget', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    const graph = graphAtLimits()
    assert.isNotNull(parseArchitectureGraph(graph))
    const row = await CodeMap.findOrFail(codeMap.id)
    if (!row.graphKey) throw new Error('no stored graph')
    const bytes = Buffer.from(JSON.stringify(graph))
    await drive.use().put(row.graphKey, gzipSync(bytes))
    const { model, calls } = describingModel()
    useModel(model)

    let started = performance.now()
    const read = await texts(client, user, codeMap.id)
    const readMs = Math.round(performance.now() - started)
    assert.lengthOf(read.missing.modules, ARCHITECTURE_GRAPH_LIMITS.nodes / 10 - 1)
    assert.lengthOf(read.missing.processes, ARCHITECTURE_GRAPH_LIMITS.processes)

    started = performance.now()
    const keys = read.missing.modules.slice(0, CODE_TEXT_LIMITS.modulesPerRequest)
    ;(await pass(client, user, codeMap.id, { modules: keys })).assertStatus(200)
    const passMs = Math.round(performance.now() - started)
    assert.deepEqual(calls, [{ modules: CODE_TEXT_LIMITS.modulesPerRequest, processes: 0 }])

    console.info(
      `graph at limits: ${bytes.length} bytes inflated; GET texts ${readMs} ms; POST with an instant model ${passMs} ms`,
    )
    assert.isBelow(readMs, AT_LIMITS_BUDGET_MS.read)
    assert.isBelow(passMs, AT_LIMITS_BUDGET_MS.preamble)
  }).timeout(60_000)
})
