import { readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import type { CodeMap as CodeMapValue } from '@coreloom-uml/codemap'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { CodeGraphNodeAnswerOutput } from '#app/code-graphs/validators/code-graphs-output'
import type { CodeMapOutput } from '#app/code-maps/validators/code-maps-output'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { MODEL_CODE_LINK_LIMITS } from '#app/model/constants/model'
import ModelElementCodeLink from '#app/model/models/model-element-code-link'
import { createElement } from '#app/model/services/model-writes'
import type {
  ModelCodeCandidatesOutput,
  ModelCodeLinkSuggestionsOutput,
  ModelCodeLinksOutput,
} from '#app/model/validators/model-output'
import Project from '#app/projects/models/project'
import type User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { json, ON, owner } from '#tests/helpers/model-views'

type Client = Parameters<typeof owner>[0]

const OFF = { enabled: false, rollout: 0, rules: [] }

/** The version 2 map of this repository (see `packages/codemap/fixtures/README.md`). */
const COMMITTED_MAP = readFileSync(
  app.makePath('../../packages/codemap/fixtures/coreloom-uml-map.json.gz'),
)
const PROJECTS_DOMAIN = 'domain:apps/api/app/projects'
const PROJECTS_CONTROLLER = 'apps/api/app/projects/controllers/projects-controller.ts'
const PROJECT_ROUTE = 'route:apps/api GET /projects/:id'
const PROJECTS_TABLE = 'table:apps/api projects'

/** An owner with the three flags of the code links on, a project, and two elements. */
async function setup(client: Client, email: string) {
  const context = await owner(client, email)
  await updateFlag(FeatureFlagKey.ArchitectureAgents, ON, context.user)
  await updateFlag(FeatureFlagKey.CodeMaps, ON, context.user)
  const api = await element(context.project, 'api', 'container', 'API')
  const projects = await element(context.project, 'projects', 'component', 'Projects', api)
  return { ...context, api, projects }
}

async function element(
  project: Project,
  key: string,
  kind: 'container' | 'component' | 'system',
  label: string,
  parentId: number | null = null,
) {
  const created = await createElement(project, { key, kind, label, parentId })
  if (!created.ok) throw new Error(`Could not create ${key}`)
  return created.value.id
}

const linksUrl = (projectId: number, elementId: number) =>
  `/projects/${projectId}/model/elements/${elementId}/code-links`

function putLinks(
  client: Client,
  user: User,
  projectId: number,
  elementId: number,
  patterns: unknown[],
) {
  return client.put(linksUrl(projectId, elementId)).headers(json).loginAs(user).json({ patterns })
}

/** The repository's map uploaded to the project through the route (`code-graph` on too). */
async function uploaded(
  client: Client,
  user: User,
  projectId: number,
  file: Buffer = COMMITTED_MAP,
) {
  await updateFlag(FeatureFlagKey.CodeGraph, ON, user)
  const response = await client
    .post(`/projects/${projectId}/code-maps`)
    .headers(json)
    .loginAs(user)
    .file('file', file, { filename: 'map.json.gz' })
  response.assertStatus(201)
  return (response.body() as { codeMap: CodeMapOutput }).codeMap
}

/**
 * The repository's map with the reads of the `projects` table it was extracted before (the
 * fixture holds no `reads`): `findOwnedProject` reads it, so the projects domain covers it.
 */
function withProjectsReads(): Buffer {
  const map = JSON.parse(gunzipSync(COMMITTED_MAP).toString('utf8')) as CodeMapValue
  map.edges.push({
    from: 'apps/api/app/projects/services/owned-project.ts#findOwnedProject',
    to: PROJECTS_TABLE,
    kind: 'reads',
    confidence: 'extracted',
  })
  map.header.edgeCount = map.edges.length
  return gzipSync(JSON.stringify(map))
}

const storedPatterns = async (elementId: number) =>
  (
    await ModelElementCodeLink.query().where('modelElementId', elementId).orderBy('codeKeyPattern')
  ).map((link) => [link.codeKeyPattern, link.match])

test.group('Model code links - writes', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('PUT replaces the whole set, which GET answers, with no coverage without a map', async ({
    client,
    assert,
  }) => {
    const { user, project, projects } = await setup(client, 'code-links-put@example.com')

    const first = await putLinks(client, user, project.id, projects, [
      PROJECTS_DOMAIN,
      'apps/web/src/projects/projects-page.tsx',
      PROJECTS_DOMAIN,
    ])
    first.assertStatus(200)
    assert.deepEqual(first.body(), {
      elementId: projects,
      patterns: ['apps/web/src/projects/projects-page.tsx', PROJECTS_DOMAIN],
      coverage: null,
    } satisfies ModelCodeLinksOutput)

    const second = await putLinks(client, user, project.id, projects, ['app:apps/web'])
    second.assertStatus(200)
    assert.deepEqual(await storedPatterns(projects), [['app:apps/web', 'exact']])

    const read = await client.get(linksUrl(project.id, projects)).headers(json).loginAs(user)
    read.assertStatus(200)
    assert.deepEqual(read.body().patterns, ['app:apps/web'])

    ;(await putLinks(client, user, project.id, projects, [])).assertStatus(200)
    assert.deepEqual(await storedPatterns(projects), [])
  })

  test('refuses a bad shape, a dot-dot path or an empty one with 422 naming the pattern', async ({
    client,
    assert,
  }) => {
    const { user, project, projects } = await setup(client, 'code-links-shape@example.com')
    await putLinks(client, user, project.id, projects, [PROJECTS_DOMAIN]).then((r) =>
      r.assertStatus(200),
    )

    for (const [patterns, field] of [
      [['app:apps/api', 'route:apps/api GET /projects'], 'patterns.1'],
      [['domain:apps/../etc'], 'patterns.0'],
      [['apps/../../etc/passwd'], 'patterns.0'],
      [['/etc/passwd'], 'patterns.0'],
      [['apps\\api\\x.ts'], 'patterns.0'],
      [[`${PROJECTS_CONTROLLER}#ProjectsController`], 'patterns.0'],
      [['app:apps/api', ''], 'patterns.1'],
      [[`domain:${'a/'.repeat(700)}b`], 'patterns.0'],
    ] as const) {
      const refused = await putLinks(client, user, project.id, projects, [...patterns])
      refused.assertStatus(422)
      assert.equal(refused.body().error.field, field, JSON.stringify(patterns))
      assert.equal(refused.body().error.code, 'invalid_pattern', JSON.stringify(patterns))
      assert.isString(refused.body().error.message)
    }
    assert.deepEqual(await storedPatterns(projects), [[PROJECTS_DOMAIN, 'exact']])

    const tooMany = Array.from(
      { length: MODEL_CODE_LINK_LIMITS.perElement + 1 },
      (_, i) => `apps/api/f${i}.ts`,
    )
    ;(await putLinks(client, user, project.id, projects, tooMany)).assertStatus(422)
    assert.deepEqual(await storedPatterns(projects), [[PROJECTS_DOMAIN, 'exact']])
  })

  test('refuses a pattern another element holds; nested patterns are allowed', async ({
    client,
    assert,
  }) => {
    const { user, project, api, projects } = await setup(client, 'code-links-held@example.com')
    ;(await putLinks(client, user, project.id, projects, [PROJECTS_DOMAIN])).assertStatus(200)

    const refused = await putLinks(client, user, project.id, api, ['app:apps/api', PROJECTS_DOMAIN])
    refused.assertStatus(422)
    assert.equal(refused.body().error.field, 'patterns.1')
    assert.equal(refused.body().error.code, 'pattern_held')
    assert.include(refused.body().error.message, 'projects')
    assert.deepEqual(await storedPatterns(api), [])

    ;(await putLinks(client, user, project.id, api, ['app:apps/api'])).assertStatus(200)
    assert.deepEqual(await storedPatterns(api), [['app:apps/api', 'exact']])
  })

  test('deleting the element takes its links; a key change keeps them', async ({
    client,
    assert,
  }) => {
    const { user, project, api, projects } = await setup(client, 'code-links-delete@example.com')
    ;(await putLinks(client, user, project.id, api, ['app:apps/api'])).assertStatus(200)
    ;(await putLinks(client, user, project.id, projects, [PROJECTS_DOMAIN])).assertStatus(200)

    await client
      .put(`/projects/${project.id}/model/elements/${api}/key`)
      .headers(json)
      .loginAs(user)
      .json({ key: 'backend' })
      .then((r) => r.assertStatus(200))
    assert.deepEqual(await storedPatterns(api), [['app:apps/api', 'exact']])

    await client
      .delete(`/projects/${project.id}/model/elements/${projects}`)
      .headers(json)
      .loginAs(user)
      .then((r) => r.assertStatus(200))
    assert.deepEqual(await storedPatterns(projects), [])
  })
})

test.group('Model code links - access', (group) => {
  group.each.setup(() => withDefaultFlags())

  const routes = (projectId: number, elementId: number) =>
    [
      ['get', linksUrl(projectId, elementId), undefined],
      ['put', linksUrl(projectId, elementId), { patterns: ['app:apps/api'] }],
      ['get', `/projects/${projectId}/model/code-candidates?q=api`, undefined],
      ['get', `/projects/${projectId}/model/code-link-suggestions`, undefined],
    ] as const

  async function call(
    client: Client,
    [method, path, body]: ReturnType<typeof routes>[number],
    as: { user?: User; bearer?: string },
  ) {
    let request = client[method](path).headers(json)
    if (as.user) request = request.loginAs(as.user)
    if (as.bearer) request = request.header('authorization', `Bearer ${as.bearer}`)
    if (body) request = request.json(body)
    return request
  }

  test("another account's project, or an element of another project, reads as 404", async ({
    client,
    assert,
  }) => {
    const { user, project, api } = await setup(client, 'code-links-owner@example.com')
    const { user: stranger } = await setup(client, 'code-links-stranger@example.com')
    for (const route of routes(project.id, api)) {
      const answer = await call(client, route, { user: stranger })
      assert.equal(answer.status(), 404, `${route[0]} ${route[1]}`)
    }

    const other = await Project.create({ userId: user.id, name: 'Other', description: null })
    for (const route of routes(other.id, api).slice(0, 2)) {
      const answer = await call(client, route, { user })
      assert.equal(answer.status(), 404, `${route[0]} ${route[1]}`)
    }
    assert.deepEqual(await storedPatterns(api), [])
  })

  test('an API token gets 401 on every route', async ({ client, assert }) => {
    const { project, api, secret } = await setup(client, 'code-links-token@example.com')
    for (const route of routes(project.id, api)) {
      const answer = await call(client, route, { bearer: secret })
      assert.equal(answer.status(), 401, `${route[0]} ${route[1]}`)
    }
  })

  test('each flag off answers 404 on every route', async ({ client, assert }) => {
    const { user, project, api } = await setup(client, 'code-links-flags@example.com')
    for (const route of routes(project.id, api)) {
      assert.equal((await call(client, route, { user })).status(), 200, `${route[0]} ${route[1]}`)
    }
    for (const flag of [
      FeatureFlagKey.ArchitectureAgents,
      FeatureFlagKey.ArchitectureModel,
      FeatureFlagKey.CodeMaps,
    ]) {
      await updateFlag(flag, OFF, user)
      for (const route of routes(project.id, api)) {
        const answer = await call(client, route, { user })
        assert.equal(answer.status(), 404, `${flag}: ${route[0]} ${route[1]}`)
      }
      await updateFlag(flag, ON, user)
    }
  })
})

test.group('Model code links - against a stored map', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })

  test("answers what the element's patterns cover, the deepest pattern winning", async ({
    client,
    assert,
  }) => {
    const { user, project, api, projects } = await setup(client, 'code-links-cover@example.com')
    const codeMap = await uploaded(client, user, project.id)
    ;(await putLinks(client, user, project.id, api, ['app:apps/api', 'apps/gone.ts'])).assertStatus(
      200,
    )

    const linked = await putLinks(client, user, project.id, projects, [PROJECTS_DOMAIN])
    linked.assertStatus(200)
    const coverage = (linked.body() as ModelCodeLinksOutput).coverage
    if (!coverage) throw new Error('expected a coverage')
    assert.equal(coverage.codeMapId, codeMap.id)
    assert.include(coverage.files, PROJECTS_CONTROLLER)
    assert.isTrue(coverage.files.every((file) => file.startsWith('apps/api/app/projects/')))
    assert.include(
      coverage.routes.map((route) => route.key),
      PROJECT_ROUTE,
    )
    assert.deepInclude(coverage.routes, { key: PROJECT_ROUTE, name: 'GET /projects/:id' })
    assert.isAbove(coverage.counts.symbols, 0)
    assert.equal(coverage.counts.files, coverage.files.length)
    assert.deepEqual(coverage.missing, [])

    const outer = await client.get(linksUrl(project.id, api)).headers(json).loginAs(user)
    outer.assertStatus(200)
    const apiCoverage = (outer.body() as ModelCodeLinksOutput).coverage
    if (!apiCoverage) throw new Error('expected a coverage')
    assert.notInclude(apiCoverage.files, PROJECTS_CONTROLLER)
    assert.notInclude(
      apiCoverage.routes.map((route) => route.key),
      PROJECT_ROUTE,
    )
    assert.isAtMost(apiCoverage.files.length, MODEL_CODE_LINK_LIMITS.listed)
    assert.isAbove(apiCoverage.counts.files, MODEL_CODE_LINK_LIMITS.listed)
    assert.deepEqual(apiCoverage.missing, ['apps/gone.ts'])
  })

  test('suggests apps/api for the container api and the projects domain for projects', async ({
    client,
    assert,
  }) => {
    const { user, project, api, projects } = await setup(client, 'code-links-suggest@example.com')
    const empty = await client
      .get(`/projects/${project.id}/model/code-link-suggestions`)
      .headers(json)
      .loginAs(user)
    assert.deepEqual(empty.body(), { codeMapId: null, suggestions: [], truncated: false })

    const codeMap = await uploaded(client, user, project.id)
    const response = await client
      .get(`/projects/${project.id}/model/code-link-suggestions`)
      .headers(json)
      .loginAs(user)
    response.assertStatus(200)
    const body = response.body() as ModelCodeLinkSuggestionsOutput
    assert.equal(body.codeMapId, codeMap.id)
    assert.deepInclude(body.suggestions, {
      elementId: api,
      elementKey: 'api',
      codeKey: 'app:apps/api',
      kind: 'app',
      reason: 'key',
    })
    assert.deepInclude(body.suggestions, {
      elementId: projects,
      elementKey: 'projects',
      codeKey: PROJECTS_DOMAIN,
      kind: 'domain',
      reason: 'key',
    })

    ;(await putLinks(client, user, project.id, projects, [PROJECTS_DOMAIN])).assertStatus(200)
    const after = await client
      .get(`/projects/${project.id}/model/code-link-suggestions`)
      .headers(json)
      .loginAs(user)
    assert.notInclude(
      (after.body() as ModelCodeLinkSuggestionsOutput).suggestions.map((s) => s.codeKey),
      PROJECTS_DOMAIN,
    )
  })

  test("searches the newest map's applications and domains by key or name", async ({
    client,
    assert,
  }) => {
    const { user, project, projects } = await setup(client, 'code-links-search@example.com')
    const codeMap = await uploaded(client, user, project.id)
    ;(await putLinks(client, user, project.id, projects, [PROJECTS_DOMAIN])).assertStatus(200)

    const response = await client
      .get(`/projects/${project.id}/model/code-candidates`)
      .qs({ q: 'PROJECTS' })
      .headers(json)
      .loginAs(user)
    response.assertStatus(200)
    const body = response.body() as ModelCodeCandidatesOutput
    assert.equal(body.codeMapId, codeMap.id)
    assert.deepInclude(body.candidates, {
      key: PROJECTS_DOMAIN,
      name: 'projects',
      kind: 'domain',
      heldBy: projects,
    })
    assert.isTrue(
      body.candidates.every(
        (c) =>
          c.key.toLowerCase().includes('projects') || c.name.toLowerCase().includes('projects'),
      ),
    )
    assert.isTrue(body.candidates.every((c) => c.kind === 'app' || c.kind === 'domain'))

    const all = await client
      .get(`/projects/${project.id}/model/code-candidates`)
      .headers(json)
      .loginAs(user)
    const everything = all.body() as ModelCodeCandidatesOutput
    // The repository's map holds fewer applications and domains than the bound.
    assert.isAtMost(everything.candidates.length, MODEL_CODE_LINK_LIMITS.candidates)
    assert.isFalse(everything.truncated)
    assert.includeMembers(
      everything.candidates.map((c) => c.key),
      ['app:apps/api', 'app:apps/web', PROJECTS_DOMAIN],
    )
    assert.deepEqual(
      everything.candidates.map((c) => c.key),
      everything.candidates.map((c) => c.key).sort(),
    )
  })

  test('the opened node of the code graph names its linked element, null with a flag off', async ({
    client,
    assert,
  }) => {
    const { user, project, api, projects, secret } = await setup(
      client,
      'code-links-badge@example.com',
    )
    const codeMap = await uploaded(client, user, project.id, withProjectsReads())
    ;(await putLinks(client, user, project.id, api, ['app:apps/api'])).assertStatus(200)
    ;(await putLinks(client, user, project.id, projects, [PROJECTS_DOMAIN])).assertStatus(200)
    const open = (key: string) =>
      client.get(`/code-maps/${codeMap.id}/graph/nodes`).qs({ key }).headers(json).loginAs(user)
    const element = async (key: string) => {
      const response = await open(key)
      response.assertStatus(200)
      return (response.body() as CodeGraphNodeAnswerOutput).element
    }
    const projectsElement = { id: projects, key: 'projects', label: 'Projects' }

    assert.deepEqual(await element(PROJECTS_DOMAIN), projectsElement)
    assert.deepEqual(await element('domain:apps/api/app/code-maps'), {
      id: api,
      key: 'api',
      label: 'API',
    })
    assert.isNull(await element('app:apps/web'))
    // An entity: its table is read and written by the projects domain's code. Twice, the second
    // from the slice kept for the map.
    assert.deepEqual(await element(PROJECTS_TABLE), projectsElement)
    assert.deepEqual(await element(PROJECTS_TABLE), projectsElement)

    // A bearer token holding `read` reads the graph, and the badge with it.
    const byToken = await client
      .get(`/code-maps/${codeMap.id}/graph/nodes`)
      .qs({ key: PROJECTS_DOMAIN })
      .headers(json)
      .header('authorization', `Bearer ${secret}`)
    byToken.assertStatus(200)
    assert.deepEqual((byToken.body() as CodeGraphNodeAnswerOutput).element, projectsElement)

    // `code-maps` off closes the route itself; either of the two others only hides the badge.
    for (const flag of [FeatureFlagKey.ArchitectureModel, FeatureFlagKey.ArchitectureAgents]) {
      await updateFlag(flag, OFF, user)
      assert.isNull(await element(PROJECTS_DOMAIN), flag)
      assert.isNull(await element(PROJECTS_TABLE), flag)
      await updateFlag(flag, ON, user)
    }
    assert.deepEqual(await element(PROJECTS_DOMAIN), projectsElement)
  })

  test('a file pattern naming a folder never takes its badge from the app pattern', async ({
    client,
    assert,
  }) => {
    const { user, project, api, projects } = await setup(client, 'code-links-typo@example.com')
    const codeMap = await uploaded(client, user, project.id)
    ;(await putLinks(client, user, project.id, api, ['app:apps/api'])).assertStatus(200)
    // The `app:` prefix forgotten: accepted as a file pattern, but it covers no folder.
    ;(await putLinks(client, user, project.id, projects, ['apps/api'])).assertStatus(200)

    const response = await client
      .get(`/code-maps/${codeMap.id}/graph/nodes`)
      .qs({ key: 'app:apps/api' })
      .headers(json)
      .loginAs(user)
    response.assertStatus(200)
    assert.equal((response.body() as CodeGraphNodeAnswerOutput).element?.id, api)
    const links = await client.get(linksUrl(project.id, projects)).headers(json).loginAs(user)
    assert.deepEqual((links.body() as ModelCodeLinksOutput).coverage?.missing, ['apps/api'])
  })
})
