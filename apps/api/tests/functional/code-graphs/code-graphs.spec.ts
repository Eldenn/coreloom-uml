import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import type { CodeMap as CodeMapValue } from '@coreloom-uml/codemap'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import type { CreatedApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'
import { CODE_GRAPH_LIMITS } from '#app/code-graphs/constants/code-graph'
import type {
  CodeGraphAnswerOutput,
  CodeGraphNodeAnswerOutput,
} from '#app/code-graphs/validators/code-graphs-output'
import { CODE_MAP_LIMITS } from '#app/code-maps/constants/code-map'
import CodeMap from '#app/code-maps/models/code-map'
import type { CodeMapOutput } from '#app/code-maps/validators/code-maps-output'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { syntheticCodeMap } from '#tests/helpers/synthetic-code-map'

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 100, rules: [] }
const PASSWORD = 'a-very-strong-passphrase'

/** The version 2 map of this repository (see `packages/codemap/fixtures/README.md`). */
const COMMITTED_MAP = readFileSync(
  app.makePath('../../packages/codemap/fixtures/coreloom-uml-map.json.gz'),
)
const CODE_MAPS_POST = 'route:apps/api POST /projects/:id/code-maps'

/**
 * Times stated for a 100,000-node map, on a developer's machine, with room for a slower CI: the
 * upload (which computes the graph in the request), and each graph route.
 */
const LARGE_MAP_BUDGET_MS = { upload: 30_000, graph: 5_000, node: 5_000, recompute: 20_000 }

async function setup({ graph = true }: { graph?: boolean } = {}) {
  const user = await User.create({
    email: `code-graphs-${Math.random().toString(36).slice(2)}@example.com`,
    password: PASSWORD,
  })
  await updateFlag(FeatureFlagKey.CodeMaps, ON, user)
  if (graph) await updateFlag(FeatureFlagKey.CodeGraph, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Coreloom', description: null })
  return { user, project }
}

async function uploaded(client: Client, user: User, projectId: number, bytes = COMMITTED_MAP) {
  const response = await client
    .post(`/projects/${projectId}/code-maps`)
    .headers(json)
    .loginAs(user)
    .file('file', bytes, { filename: 'map.json.gz' })
  response.assertStatus(201)
  return (response.body() as { codeMap: CodeMapOutput }).codeMap
}

async function graphKey(id: number): Promise<string | null> {
  return (await CodeMap.findOrFail(id)).graphKey
}

function nodeUrl(id: number, key: string, depth?: number) {
  const query = new URLSearchParams({
    key,
    ...(depth === undefined ? {} : { depth: String(depth) }),
  })
  return `/code-maps/${id}/graph/nodes?${query.toString()}`
}

test.group('Code graph', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })

  test('is computed and stored beside the map when the map is uploaded', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)

    const key = await graphKey(codeMap.id)
    assert.match(key ?? '', new RegExp(`^code-graphs/${project.id}/[0-9a-f-]{36}\\.json\\.gz$`))
    assert.isTrue(await drive.use().exists(key ?? ''))
  })

  test('answers the system and application levels', async ({ client, assert }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)

    const response = await client.get(`/code-maps/${codeMap.id}/graph`).headers(json).loginAs(user)

    response.assertStatus(200)
    const body = response.body() as CodeGraphAnswerOutput
    const keys = body.nodes.map((node) => node.key)
    for (const expected of [
      'app:apps/api',
      'app:apps/web',
      'app:apps/cli',
      'app:packages/uml',
      'system:worker:apps/api',
      'system:store:postgres',
      'system:store:redis',
      'system:store:object-storage',
      'system:service:e2b',
      'domain:apps/api/app/code-maps',
    ]) {
      assert.include(keys, expected)
    }
    assert.equal(body.nodes.find((node) => node.key === 'app:packages/uml')?.kind, 'library')
    // No entity and no process at these levels: the browser opens a module for them.
    assert.notInclude(
      body.nodes.map((node) => node.kind),
      'entity',
    )
    assert.isAtMost(body.nodes.length, CODE_GRAPH_LIMITS.nodes)
    assert.isAtMost(body.edges.length, CODE_GRAPH_LIMITS.edges)
  })

  test('opens a module with its processes and entities, and a process alone', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)

    const domain = await client
      .get(nodeUrl(codeMap.id, 'domain:apps/api/app/code-maps'))
      .headers(json)
      .loginAs(user)
    domain.assertStatus(200)
    const opened = domain.body() as CodeGraphNodeAnswerOutput
    assert.equal(opened.node?.kind, 'domain')
    assert.include(
      opened.processes.map((process) => process.key),
      CODE_MAPS_POST,
    )
    assert.include(
      opened.children.map((child) => child.key),
      'table:apps/api code_maps',
    )

    const process = await client
      .get(nodeUrl(codeMap.id, CODE_MAPS_POST, 1))
      .headers(json)
      .loginAs(user)
    process.assertStatus(200)
    const [tree] = (process.body() as CodeGraphNodeAnswerOutput).processes
    assert.equal(tree?.steps[0]?.name, 'CodeMapsController.store')
    // Cut at the depth asked for.
    assert.isTrue(tree?.steps.every((step) => step.depth <= 1))
    assert.isTrue(tree?.truncated)

    ;(
      await client.get(nodeUrl(codeMap.id, 'nothing:here')).headers(json).loginAs(user)
    ).assertStatus(404)
    ;(
      await client
        .get(nodeUrl(codeMap.id, CODE_MAPS_POST, CODE_GRAPH_LIMITS.processDepth + 1))
        .headers(json)
        .loginAs(user)
    ).assertStatus(422)
  })

  test('is read with an API token that holds read', async ({ client }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    const token = await client
      .post('/account/api-tokens')
      .headers(json)
      .loginAs(user)
      .json({ name: 'CLI', abilities: ['read'], expiresInDays: 30 })
    token.assertStatus(201)
    const authorization = `Bearer ${(token.body() as CreatedApiTokenOutput).secret}`

    ;(
      await client.get(`/code-maps/${codeMap.id}/graph`).headers({ ...json, authorization })
    ).assertStatus(200)
  })

  test('404 while code-graph or code-maps is off', async ({ client }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)

    await updateFlag(FeatureFlagKey.CodeGraph, OFF, user)
    ;(await client.get(`/code-maps/${codeMap.id}/graph`).headers(json).loginAs(user)).assertStatus(
      404,
    )
    ;(
      await client.get(nodeUrl(codeMap.id, 'app:apps/api')).headers(json).loginAs(user)
    ).assertStatus(404)

    await updateFlag(FeatureFlagKey.CodeGraph, ON, user)
    await updateFlag(FeatureFlagKey.CodeMaps, OFF, user)
    ;(await client.get(`/code-maps/${codeMap.id}/graph`).headers(json).loginAs(user)).assertStatus(
      404,
    )
  })

  test('another account’s map reads as 404', async ({ client }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    const { user: other } = await setup()

    ;(await client.get(`/code-maps/${codeMap.id}/graph`).headers(json).loginAs(other)).assertStatus(
      404,
    )
    ;(
      await client.get(nodeUrl(codeMap.id, 'app:apps/api')).headers(json).loginAs(other)
    ).assertStatus(404)
  })

  test('a map stored while the flag was off gets its graph on the first read', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup({ graph: false })
    const codeMap = await uploaded(client, user, project.id)
    assert.isNull(await graphKey(codeMap.id))

    await updateFlag(FeatureFlagKey.CodeGraph, ON, user)
    const response = await client.get(`/code-maps/${codeMap.id}/graph`).headers(json).loginAs(user)

    response.assertStatus(200)
    const key = await graphKey(codeMap.id)
    assert.isNotNull(key)
    assert.isTrue(await drive.use().exists(key ?? ''))
  })

  test('a graph file gone is computed again, and the row names the new one', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    const lost = (await graphKey(codeMap.id)) as string
    await drive.use().delete(lost)

    ;(await client.get(`/code-maps/${codeMap.id}/graph`).headers(json).loginAs(user)).assertStatus(
      200,
    )

    const key = await graphKey(codeMap.id)
    assert.notEqual(key, lost)
    assert.isTrue(await drive.use().exists(key ?? ''))
  })

  test('deleting a map deletes its graph file', async ({ client, assert }) => {
    const { user, project } = await setup()
    const codeMap = await uploaded(client, user, project.id)
    const key = (await graphKey(codeMap.id)) as string

    ;(await client.delete(`/code-maps/${codeMap.id}`).headers(json).loginAs(user)).assertStatus(204)

    assert.isFalse(await drive.use().exists(key))
  })

  test('deleting the project, or the account, deletes the graph files', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const first = await uploaded(client, user, project.id)
    const firstKey = (await graphKey(first.id)) as string
    ;(await client.delete(`/projects/${project.id}`).headers(json).loginAs(user)).assertStatus(204)
    assert.isFalse(await drive.use().exists(firstKey))

    const other = await Project.create({ userId: user.id, name: 'Other', description: null })
    const second = await uploaded(client, user, other.id)
    const secondKey = (await graphKey(second.id)) as string
    ;(
      await client.delete('/account').headers(json).loginAs(user).json({ password: PASSWORD })
    ).assertStatus(204)
    assert.isFalse(await drive.use().exists(secondKey))
  })

  test('a map pruned past the newest five goes with its graph file', async ({ client, assert }) => {
    const { user, project } = await setup()
    const small = gzipSync(JSON.stringify(syntheticCodeMap(200)))
    const oldest = await uploaded(client, user, project.id, small)
    const oldestKey = (await graphKey(oldest.id)) as string
    for (let index = 0; index < CODE_MAP_LIMITS.perProject; index += 1) {
      await uploaded(client, user, project.id, small)
    }

    assert.isNull(await CodeMap.find(oldest.id))
    assert.isFalse(await drive.use().exists(oldestKey))
  })

  test('answers within its limits and its time on a 100,000-node map', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup()
    const map: CodeMapValue = syntheticCodeMap(100_000)
    assert.isAbove(map.nodes.length, 99_000)
    const bytes = gzipSync(JSON.stringify(map))

    let started = performance.now()
    const codeMap = await uploaded(client, user, project.id, bytes)
    const upload = performance.now() - started
    assert.isNotNull(await graphKey(codeMap.id))

    started = performance.now()
    const overview = await client.get(`/code-maps/${codeMap.id}/graph`).headers(json).loginAs(user)
    const graph = performance.now() - started
    overview.assertStatus(200)
    const body = overview.body() as CodeGraphAnswerOutput
    assert.isAtMost(body.nodes.length, CODE_GRAPH_LIMITS.nodes)
    assert.isAtMost(body.edges.length, CODE_GRAPH_LIMITS.edges)

    started = performance.now()
    const opened = await client
      .get(nodeUrl(codeMap.id, 'domain:apps/api/app/d0'))
      .headers(json)
      .loginAs(user)
    const node = performance.now() - started
    opened.assertStatus(200)
    const domain = opened.body() as CodeGraphNodeAnswerOutput
    assert.isAtMost(domain.children.length, CODE_GRAPH_LIMITS.nodes)
    assert.isAtMost(domain.processes.length, CODE_GRAPH_LIMITS.processes)
    for (const process of domain.processes) {
      assert.isTrue(process.steps.every((step) => step.depth <= CODE_GRAPH_LIMITS.processDepth))
    }

    // A map stored before the graph: read, built and stored again in the request.
    await CodeMap.query().where('id', codeMap.id).update({ graphKey: null })
    started = performance.now()
    ;(await client.get(`/code-maps/${codeMap.id}/graph`).headers(json).loginAs(user)).assertStatus(
      200,
    )
    const recompute = performance.now() - started

    console.info(
      `code graph, 100,000-node map: upload ${Math.round(upload)} ms, graph ${Math.round(graph)} ms, ` +
        `node ${Math.round(node)} ms, recomputed on read ${Math.round(recompute)} ms`,
    )
    assert.isBelow(upload, LARGE_MAP_BUDGET_MS.upload)
    assert.isBelow(graph, LARGE_MAP_BUDGET_MS.graph)
    assert.isBelow(node, LARGE_MAP_BUDGET_MS.node)
    assert.isBelow(recompute, LARGE_MAP_BUDGET_MS.recompute)
  }).timeout(120_000)
})
