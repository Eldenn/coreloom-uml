import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import AgentConfigTool from '#app/agent-configs/models/agent-config-tool'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import RefreshToolsJob from '#app/jobs/refresh-tools_job'
import { ToolVersionStatus } from '#app/tools/constants/tool'
import CatalogTool from '#app/tools/models/catalog-tool'
import ToolVersion from '#app/tools/models/tool-version'
import { refreshToolCatalog } from '#app/tools/services/tools-catalog'
import { releaseToolsRefresh } from '#app/tools/services/tools-refresh-lock'
import User from '#app/users/models/user'
import env from '#start/env'
import { entry } from '#tests/helpers/tool-registry'

const json = { accept: 'application/json' }
const ADMIN = 'tools-admin@example.com'
const PASSWORD = 'a-very-strong-passphrase'
const FLAG_ON = { enabled: true, rollout: 100, rules: [] }

type Client = TestContext['client']

const ISSUES = entry({
  name: 'io.github.acme/issues-mcp',
  title: 'Acme issues',
  description: 'Read and file issues.',
  version: '1.2.0',
  packages: [
    {
      registryType: 'npm',
      identifier: '@acme/issues',
      version: '1.2.0',
      transport: { type: 'stdio' },
      environmentVariables: [{ name: 'ACME_TOKEN', isRequired: true, isSecret: true }],
    },
  ],
})
const DOCS = entry({
  name: 'com.acme/mcp',
  title: 'Acme docs',
  version: '3.0.0',
  remotes: [{ type: 'streamable-http', url: 'https://docs.acme.dev/mcp' }],
})
const LEGACY = entry({
  name: 'io.github.acme/legacy',
  version: '0.1.0',
  remotes: [{ type: 'sse', url: 'https://legacy.acme.dev/sse' }],
})
/** An older version the registry still lists: never kept. */
const OLD_DOCS = entry({ name: 'com.acme/mcp', version: '2.0.0', remotes: [] }, { isLatest: false })

/** A registry answering `pages` in turn, following the cursor; `calls` holds the URLs asked. */
function fakeRegistry(pages: unknown[][]) {
  const calls: URL[] = []
  const fn = (async (input: string | URL) => {
    const url = new URL(String(input))
    calls.push(url)
    const index = Number(url.searchParams.get('cursor') ?? 0)
    const next = index + 1 < pages.length ? String(index + 1) : undefined
    return new Response(
      JSON.stringify({
        servers: pages[index] ?? [],
        metadata: { count: pages[index]?.length ?? 0, nextCursor: next },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }) as typeof fetch
  return { fn, calls }
}

/** A global transaction that starts with an empty tool catalog and no flag stored. */
async function withEmptyToolCatalog() {
  const rollback = await testUtils.db().withGlobalTransaction()
  await db.from('tools').delete()
  await db.from('tool_registry_reads').delete()
  await db.from('feature_flag_changes').delete()
  await db.from('feature_flags').delete()
  return rollback
}

async function approve(registryName: string) {
  const tool = await CatalogTool.findByOrFail('registryName', registryName)
  const version = await ToolVersion.query().where('toolId', tool.id).firstOrFail()
  version.status = ToolVersionStatus.Approved
  await version.save()
  return { tool, version }
}

async function owner(flag = true) {
  const user = await User.create({
    email: `tools-${Math.random().toString(36).slice(2)}@example.com`,
    password: PASSWORD,
  })
  if (flag) await updateFlag(FeatureFlagKey.AgentTools, FLAG_ON, user)
  return user
}

async function config(client: Client, user: User) {
  const created = await client
    .post('/agent-configs')
    .headers(json)
    .loginAs(user)
    .json({ name: 'Storefront', projectId: null, targets: ['claude-code'] })
  created.assertStatus(201)
  return created.body().config.id as number
}

test.group('Tool catalog - registry read', (group) => {
  group.each.setup(() => withEmptyToolCatalog())

  test('the first read takes the whole registry and keeps the latest versions, pending', async ({
    assert,
  }) => {
    const registry = fakeRegistry([
      [ISSUES, OLD_DOCS],
      [DOCS, LEGACY, { junk: true }],
    ])
    const report = await refreshToolCatalog({ fetch: registry.fn })

    assert.equal(registry.calls.length, 2)
    assert.equal(registry.calls[0].origin, 'https://registry.modelcontextprotocol.io')
    assert.equal(registry.calls[0].searchParams.get('version'), 'latest')
    assert.isNull(registry.calls[0].searchParams.get('updated_since'))
    assert.equal(registry.calls[1].searchParams.get('cursor'), '1')
    assert.include(report, {
      since: null,
      pages: 2,
      read: 5,
      unreadable: 1,
      servers: 3,
      created: 3,
      versions: 3,
      unsupported: 1,
    })

    const tools = await CatalogTool.query().preload('versions').orderBy('registryName')
    assert.deepEqual(
      tools.map((tool) => [tool.registryName, tool.latestVersion, tool.versions.length]),
      [
        ['com.acme/mcp', '3.0.0', 1],
        ['io.github.acme/issues-mcp', '1.2.0', 1],
        ['io.github.acme/legacy', '0.1.0', 1],
      ],
    )
    for (const tool of tools) assert.equal(tool.versions[0].status, ToolVersionStatus.Pending)
    const legacy = tools[2].versions[0]
    assert.isNull(legacy.definition)
    assert.match(legacy.problem ?? '', /over sse/)
    assert.deepEqual(tools[0].versions[0].definition, {
      kind: 'mcp-http',
      slug: 'acme',
      name: 'Acme docs',
      source: 'registry',
      instructions: null,
      url: 'https://docs.acme.dev/mcp',
      env: [],
      headers: [],
    })
  })

  test('the next read asks for the changes only, adds a new version and prunes the old one', async ({
    assert,
  }) => {
    await refreshToolCatalog({ fetch: fakeRegistry([[ISSUES, DOCS]]).fn })
    await approve('com.acme/mcp')

    const issues2 = structuredClone(ISSUES)
    const server = issues2.server as typeof issues2.server & { packages: { version: string }[] }
    server.version = '1.3.0'
    server.packages[0].version = '1.3.0'
    const docs4 = structuredClone(DOCS)
    docs4.server.version = '4.0.0'
    const registry = fakeRegistry([[issues2, docs4]])
    const report = await refreshToolCatalog({ fetch: registry.fn })

    const since = registry.calls[0].searchParams.get('updated_since')
    assert.isNotNull(since)
    assert.isNull(registry.calls[0].searchParams.get('version'))
    // An hour before the last complete read started.
    assert.isBelow(new Date(since as string).getTime(), Date.now() - 59 * 60_000)
    assert.include(report, { servers: 2, created: 0, versions: 2, pruned: 1 })

    const issues = await CatalogTool.query()
      .where('registryName', 'io.github.acme/issues-mcp')
      .preload('versions')
      .firstOrFail()
    // 1.2.0 was never approved: gone.
    assert.deepEqual(
      issues.versions.map((version) => version.version),
      ['1.3.0'],
    )
    const docs = await CatalogTool.query()
      .where('registryName', 'com.acme/mcp')
      .preload('versions', (query) => query.orderBy('id'))
      .firstOrFail()
    // The approved 3.0.0 stays, still the one owners attach until 4.0.0 is approved.
    assert.deepEqual(
      docs.versions.map((version) => [version.version, version.status]),
      [
        ['3.0.0', 'approved'],
        ['4.0.0', 'pending'],
      ],
    )
  })

  test('a read the registry cuts short is not complete, so the next one starts over', async ({
    assert,
  }) => {
    const failing = (async () => new Response('down', { status: 503 })) as typeof fetch
    await assert.rejects(() => refreshToolCatalog({ fetch: failing }), /answered 503/)
    const reads = await db.from('tool_registry_reads')
    assert.lengthOf(reads, 1)
    assert.isFalse(reads[0].complete)
    assert.match(reads[0].error, /503/)

    const registry = fakeRegistry([[ISSUES]])
    await refreshToolCatalog({ fetch: registry.fn })
    assert.equal(registry.calls[0].searchParams.get('version'), 'latest')
  })
})

test.group('Tool catalog - admin', (group) => {
  group.each.setup(() => withEmptyToolCatalog())
  group.each.setup(() => {
    env.set('DEFAULT_ACCOUNT_EMAIL', ADMIN)
    env.set('DEFAULT_ACCOUNT_PASSWORD', 'the-default-passphrase')
    return async () => {
      env.set('DEFAULT_ACCOUNT_EMAIL', '')
      env.set('DEFAULT_ACCOUNT_PASSWORD', '')
      await releaseToolsRefresh()
    }
  })

  test('the admin lists the catalog by state and approves or rejects a version', async ({
    client,
    assert,
  }) => {
    await refreshToolCatalog({ fetch: fakeRegistry([[ISSUES, DOCS, LEGACY]]).fn })
    const admin = await User.create({ email: ADMIN, password: PASSWORD })
    const list = (query = '') => client.get(`/admin/tools${query}`).headers(json).loginAs(admin)

    const all = await list()
    all.assertStatus(200)
    assert.equal(all.body().meta.total, 3)
    assert.isTrue(all.body().lastRead.complete)
    const names = (response: Awaited<ReturnType<typeof list>>) =>
      response
        .body()
        .data.map((tool: { registryName: string }) => tool.registryName)
        .sort()
    assert.deepEqual(names(await list('?state=pending')), [
      'com.acme/mcp',
      'io.github.acme/issues-mcp',
    ])
    assert.deepEqual(names(await list('?state=unsupported')), ['io.github.acme/legacy'])
    assert.deepEqual(names(await list('?search=docs')), ['com.acme/mcp'])

    const issues = (await list('?search=issues')).body().data[0]
    assert.equal(issues.state, 'pending')
    assert.equal(issues.latest.tool.package.identifier, '@acme/issues')

    const approved = await client
      .patch(`/admin/tool-versions/${issues.latest.id}`)
      .headers(json)
      .loginAs(admin)
      .json({ status: 'approved', reason: 'Read its package.' })
    approved.assertStatus(200)
    assert.equal(approved.body().version.status, 'approved')
    assert.deepEqual(names(await list('?state=attachable')), ['io.github.acme/issues-mcp'])
    const reviewed = await ToolVersion.findOrFail(issues.latest.id)
    assert.equal(reviewed.reviewedBy, admin.id)
    assert.equal(reviewed.reviewReason, 'Read its package.')

    const legacy = (await list('?state=unsupported')).body().data[0]
    const refused = await client
      .patch(`/admin/tool-versions/${legacy.latest.id}`)
      .headers(json)
      .loginAs(admin)
      .json({ status: 'approved' })
    refused.assertStatus(409)
    assert.match(refused.body().error.problem, /over sse/)

    const docs = (await list('?search=docs')).body().data[0]
    await client
      .patch(`/admin/tool-versions/${docs.latest.id}`)
      .headers(json)
      .loginAs(admin)
      .json({ status: 'rejected' })
      .then((response) => response.assertStatus(200))
    assert.deepEqual(names(await list('?state=rejected')), ['com.acme/mcp'])
  })

  test('the admin blocks a tool and allows it again', async ({ client, assert }) => {
    await refreshToolCatalog({ fetch: fakeRegistry([[ISSUES]]).fn })
    const { tool } = await approve('io.github.acme/issues-mcp')
    const admin = await User.create({ email: ADMIN, password: PASSWORD })

    const blocked = await client
      .patch(`/admin/tools/${tool.id}`)
      .headers(json)
      .loginAs(admin)
      .json({ blocked: true, reason: 'Sends data away.' })
    blocked.assertStatus(200)
    await tool.refresh()
    assert.isTrue(tool.blocked)
    assert.equal(tool.blockedReason, 'Sends data away.')
    const row = (await client.get('/admin/tools?state=blocked').headers(json).loginAs(admin)).body()
      .data[0]
    assert.equal(row.state, 'blocked')

    await client
      .patch(`/admin/tools/${tool.id}`)
      .headers(json)
      .loginAs(admin)
      .json({ blocked: false })
      .then((response) => response.assertStatus(200))
    await tool.refresh()
    assert.isFalse(tool.blocked)
    assert.isNull(tool.blockedReason)

    await client
      .patch('/admin/tools/999999')
      .headers(json)
      .loginAs(admin)
      .json({ blocked: true })
      .then((response) => response.assertStatus(404))
  })

  test('the admin queues one read of the registry at a time', async ({ client, assert }) => {
    const sent: unknown[] = []
    const own = Object.getOwnPropertyDescriptor(RefreshToolsJob, 'dispatch')
    Object.defineProperty(RefreshToolsJob, 'dispatch', {
      configurable: true,
      writable: true,
      value: async (data: unknown) => {
        sent.push(data)
      },
    })
    try {
      const admin = await User.create({ email: ADMIN, password: PASSWORD })
      const ask = () => client.post('/admin/tools/refresh').headers(json).loginAs(admin)
      ;(await ask()).assertStatus(202)
      ;(await ask()).assertStatus(409)
      assert.lengthOf(sent, 1)
    } finally {
      if (own) Object.defineProperty(RefreshToolsJob, 'dispatch', own)
      else delete (RefreshToolsJob as unknown as Record<string, unknown>).dispatch
    }
  })

  test('other accounts get a 404 on every admin route', async ({ client }) => {
    const user = await owner()
    for (const request of [
      client.get('/admin/tools'),
      client.post('/admin/tools/refresh'),
      client.patch('/admin/tools/1').json({ blocked: true }),
      client.patch('/admin/tool-versions/1').json({ status: 'approved' }),
    ]) {
      ;(await request.headers(json).loginAs(user)).assertStatus(404)
    }
  })
})

test.group('Tool catalog - attaching', (group) => {
  group.each.setup(() => withEmptyToolCatalog())

  test('owners list the approved tools only, behind the flag', async ({ client, assert }) => {
    await refreshToolCatalog({ fetch: fakeRegistry([[ISSUES, DOCS, LEGACY]]).fn })
    await approve('io.github.acme/issues-mcp')

    ;(
      await client
        .get('/tools')
        .headers(json)
        .loginAs(await owner(false))
    ).assertStatus(404)

    const listed = await client
      .get('/tools')
      .headers(json)
      .loginAs(await owner())
    listed.assertStatus(200)
    assert.equal(listed.body().meta.total, 1)
    assert.deepEqual(listed.body().data[0].tool.package, {
      registryType: 'npm',
      identifier: '@acme/issues',
      version: '1.2.0',
    })
    assert.equal(listed.body().data[0].version, '1.2.0')

    const tool = await CatalogTool.findByOrFail('registryName', 'io.github.acme/issues-mcp')
    tool.blocked = true
    await tool.save()
    const none = await client
      .get('/tools')
      .headers(json)
      .loginAs(await owner())
    assert.equal(none.body().meta.total, 0)
  })

  test('an owner attaches an approved tool, which records its version and keeps its fields', async ({
    client,
    assert,
  }) => {
    await refreshToolCatalog({ fetch: fakeRegistry([[ISSUES, DOCS]]).fn })
    const { tool } = await approve('io.github.acme/issues-mcp')
    const user = await owner()
    const configId = await config(client, user)
    const attach = (body: object) =>
      client.post(`/agent-configs/${configId}/tools`).headers(json).loginAs(user).json(body)

    const created = await attach({ catalogTool: tool.id })
    created.assertStatus(201)
    const attached = created.body().tool
    assert.include(attached, { slug: 'issues', source: 'registry', kind: 'mcp-stdio' })
    assert.deepEqual(attached.registry, { name: 'io.github.acme/issues-mcp', version: '1.2.0' })
    assert.deepEqual(attached.env, [{ name: 'ACME_TOKEN', description: null, required: true }])

    // The same server twice needs another slug.
    ;(await attach({ catalogTool: tool.id })).assertStatus(409)
    const second = await attach({ catalogTool: tool.id, slug: 'issues-2' })
    second.assertStatus(201)
    assert.equal(second.body().tool.slug, 'issues-2')

    // A pending version, an unknown tool: not attachable.
    const docs = await CatalogTool.findByOrFail('registryName', 'com.acme/mcp')
    ;(await attach({ catalogTool: docs.id })).assertStatus(422)
    ;(await attach({ catalogTool: 999999 })).assertStatus(422)

    // Only its instructions change.
    const patch = (body: object) =>
      client
        .patch(`/agent-configs/${configId}/tools/${attached.id}`)
        .headers(json)
        .loginAs(user)
        .json({ tool: body })
    const moved = await patch({ args: ['--write'] })
    moved.assertStatus(422)
    assert.match(moved.body().error.message, /catalog only takes new instructions/)
    const noted = await patch({ instructions: 'File an issue for every bug found.' })
    noted.assertStatus(200)
    assert.equal(noted.body().tool.instructions, 'File an issue for every bug found.')

    // The generation renders it like any other tool: through `coreloom-uml mcp run`.
    const row = await AgentConfigTool.findOrFail(attached.id)
    assert.equal(row.registryVersion, '1.2.0')
    const generated = await client
      .post(`/agent-configs/${configId}/generations`)
      .headers(json)
      .loginAs(user)
    generated.assertStatus(201)
    const mcp = generated
      .body()
      .generations[0].files.find((file: { path: string }) => file.path === '.mcp.json')
    assert.include(mcp.content, '"args": [\n        "mcp",\n        "run",\n        "issues"')
  })
})
