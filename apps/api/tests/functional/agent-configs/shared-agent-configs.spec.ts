import testUtils from '@adonisjs/core/services/test_utils'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { AGENT_GENERATIONS_KEPT } from '#app/agent-configs/constants/agent-config'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigGeneration from '#app/agent-configs/models/agent-config-generation'
import {
  deleteAgentConfig,
  setProjectAgentConfig,
} from '#app/agent-configs/services/agent-config-writes'
import { createGenerations } from '#app/agent-configs/services/agent-generations'
import Architecture from '#app/architectures/models/architecture'
import Project from '#app/projects/models/project'
import { deleteProject } from '#app/projects/services/project-writes'
import User from '#app/users/models/user'

const json = { accept: 'application/json' }

type Client = TestContext['client']
type Generation = {
  id: number
  projectId: number | null
  files: { path: string; content: string }[]
}
type Impact = {
  project: { id: number; name: string } | null
  latestGeneration: { id: number } | null
  impact: { stale: boolean } | null
}

function makeUser() {
  return User.create({
    email: `shared-configs-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
}

function makeConfig(user: User, name = 'My method') {
  return AgentConfig.create({ userId: user.id, name, targets: ['generic'], revision: 1 })
}

/** A project with one architecture, `<name> architecture`. */
async function makeProject(user: User, name: string, config: AgentConfig | null = null) {
  const project = await Project.create({
    userId: user.id,
    name,
    description: null,
    agentConfigId: config?.id ?? null,
  })
  await Architecture.create({
    userId: user.id,
    projectId: project.id,
    title: `${name} architecture`,
  })
  return project
}

function link(client: Client, user: User, projectId: number, agentConfigId: number | null) {
  return client
    .put(`/projects/${projectId}/agent-config`)
    .headers(json)
    .loginAs(user)
    .json({ agentConfigId })
}

async function generate(client: Client, user: User, configId: number) {
  const response = await client
    .post(`/agent-configs/${configId}/generations`)
    .headers(json)
    .loginAs(user)
  response.assertStatus(201)
  return response.body().generations as Generation[]
}

async function impactsOf(client: Client, user: User, configId: number) {
  const response = await client.get(`/agent-configs/${configId}`).headers(json).loginAs(user)
  response.assertStatus(200)
  return response.body().impacts as Impact[]
}

function agentsMd(generation: Generation) {
  return generation.files.find((file) => file.path === 'AGENTS.md')?.content ?? ''
}

test.group('Shared agent configs - the link', (group) => {
  group.each.setup(() => testUtils.db().withGlobalTransaction())

  test('a project picks, replaces and removes existing conventions', async ({ client, assert }) => {
    const user = await makeUser()
    const first = await makeConfig(user, 'First')
    const second = await makeConfig(user, 'Second')
    const shop = await makeProject(user, 'Shop', first)
    const blog = await makeProject(user, 'Blog')

    const picked = await link(client, user, blog.id, first.id)
    picked.assertStatus(200)
    assert.equal(picked.body().project.agentConfigCount, 1)

    const shown = await client.get(`/agent-configs/${first.id}`).headers(json).loginAs(user)
    assert.deepEqual(shown.body().config.projects, [
      { id: shop.id, name: 'Shop' },
      { id: blog.id, name: 'Blog' },
    ])
    // A link changes nothing the projects share.
    assert.equal(shown.body().config.revision, 1)

    ;(await link(client, user, blog.id, second.id)).assertStatus(200)
    const ofBlog = await client
      .get('/agent-configs')
      .qs({ projectId: blog.id })
      .headers(json)
      .loginAs(user)
    assert.deepEqual(
      ofBlog.body().data.map((item: { id: number }) => item.id),
      [second.id],
    )

    const removed = await link(client, user, blog.id, null)
    removed.assertStatus(200)
    assert.equal(removed.body().project.agentConfigCount, 0)
    assert.equal((await Project.findOrFail(shop.id)).agentConfigId, first.id)
  })

  test('answers 404 for a project or conventions of another account', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    const other = await makeUser()
    const mine = await makeProject(user, 'Mine')
    const theirs = await makeProject(other, 'Theirs')
    const myConfig = await makeConfig(user)
    const theirConfig = await makeConfig(other)

    ;(await link(client, user, mine.id, theirConfig.id)).assertStatus(404)
    ;(await link(client, user, theirs.id, myConfig.id)).assertStatus(404)
    ;(await link(client, user, theirs.id, null)).assertStatus(404)
    assert.isNull((await Project.findOrFail(mine.id)).agentConfigId)
  })

  test('deleting a project leaves the conventions and takes its generations', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    const config = await makeConfig(user)
    const shop = await makeProject(user, 'Shop', config)
    const blog = await makeProject(user, 'Blog', config)
    await generate(client, user, config.id)

    ;(await client.delete(`/projects/${shop.id}`).headers(json).loginAs(user)).assertStatus(204)
    const left = await AgentConfigGeneration.query().where('agentConfigId', config.id)
    assert.deepEqual(
      left.map((generation) => generation.projectId),
      [blog.id],
    )

    ;(await client.delete(`/projects/${blog.id}`).headers(json).loginAs(user)).assertStatus(204)
    assert.isNotNull(await AgentConfig.find(config.id))
  })

  test('deleting the conventions leaves the projects without any', async ({ client, assert }) => {
    const user = await makeUser()
    const config = await makeConfig(user)
    const shop = await makeProject(user, 'Shop', config)

    ;(await client.delete(`/agent-configs/${config.id}`).headers(json).loginAs(user)).assertStatus(
      204,
    )
    assert.isNull((await Project.findOrFail(shop.id)).agentConfigId)
  })
})

test.group('Shared agent configs - generations', (group) => {
  group.each.setup(() => testUtils.db().withGlobalTransaction())

  test('each project gets the same rules with its own architecture', async ({ client, assert }) => {
    const user = await makeUser()
    const config = await makeConfig(user)
    const shop = await makeProject(user, 'Shop', config)
    const blog = await makeProject(user, 'Blog', config)
    const rule = await client
      .post(`/agent-configs/${config.id}/rules`)
      .headers(json)
      .loginAs(user)
      .json({ section: 'Workflow', text: 'Open small pull requests.' })
    rule.assertStatus(201)
    assert.lengthOf(rule.body().impacts, 2)

    const generations = await generate(client, user, config.id)
    assert.deepEqual(
      generations.map((generation) => generation.projectId),
      [shop.id, blog.id],
    )
    const [ofShop, ofBlog] = generations.map(agentsMd)
    for (const content of [ofShop, ofBlog]) assert.include(content, 'Open small pull requests.')
    assert.include(ofShop, 'Shop architecture')
    assert.notInclude(ofShop, 'Blog')
    assert.include(ofBlog, 'Blog architecture')
    assert.notInclude(ofBlog, 'Shop')
  })

  test('only the projects whose files changed are stale and generated again', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    const config = await makeConfig(user)
    const shop = await makeProject(user, 'Shop', config)
    const blog = await makeProject(user, 'Blog', config)
    const stale = async () =>
      (await impactsOf(client, user, config.id)).map((item) => item.impact?.stale ?? null)

    assert.deepEqual(await stale(), [null, null])
    const first = await generate(client, user, config.id)
    assert.deepEqual(await stale(), [false, false])
    const impacts = await impactsOf(client, user, config.id)
    assert.deepEqual(
      impacts.map((item) => [item.project?.id, item.latestGeneration?.id]),
      [
        [shop.id, first[0]?.id],
        [blog.id, first[1]?.id],
      ],
    )

    await Architecture.query().where('projectId', shop.id).update({ title: 'Payments' })
    assert.deepEqual(await stale(), [true, false])
    assert.deepEqual(
      (await generate(client, user, config.id)).map((generation) => generation.projectId),
      [shop.id],
    )

    const changed = await client
      .patch(`/agent-configs/${config.id}`)
      .headers(json)
      .loginAs(user)
      .json({ notes: 'Ship on Fridays.' })
    changed.assertStatus(200)
    assert.deepEqual(await stale(), [true, true])
    assert.lengthOf(await generate(client, user, config.id), 2)
    // Nothing is stale: asked all the same, every project is generated again.
    assert.lengthOf(await generate(client, user, config.id), 2)
  })

  test('a project just linked is the only one to generate', async ({ client, assert }) => {
    const user = await makeUser()
    const config = await makeConfig(user)
    await makeProject(user, 'Shop', config)
    await generate(client, user, config.id)
    const blog = await makeProject(user, 'Blog', config)

    assert.deepEqual(
      (await generate(client, user, config.id)).map((generation) => generation.projectId),
      [blog.id],
    )
  })

  test('keeps the newest generations of each project', async ({ client, assert }) => {
    const user = await makeUser()
    const config = await makeConfig(user)
    const shop = await makeProject(user, 'Shop', config)
    const blog = await makeProject(user, 'Blog', config)
    const [, ofBlog] = await generate(client, user, config.id)
    for (let index = 0; index <= AGENT_GENERATIONS_KEPT; index += 1) {
      await Architecture.query()
        .where('projectId', shop.id)
        .update({ title: `Version ${index}` })
      await generate(client, user, config.id)
    }

    const kept = await AgentConfigGeneration.query().where('agentConfigId', config.id)
    assert.lengthOf(
      kept.filter((generation) => generation.projectId === shop.id),
      AGENT_GENERATIONS_KEPT,
    )
    assert.deepEqual(
      kept.filter((generation) => generation.projectId === blog.id).map(({ id }) => id),
      [ofBlog?.id],
    )
    const listed = await client
      .get(`/agent-configs/${config.id}/generations`)
      .qs({ projectId: blog.id })
      .headers(json)
      .loginAs(user)
    assert.equal(listed.body().meta.total, 1)
  })

  test('the diagrams to read from are those of every project, each with its project', async ({
    client,
    assert,
  }) => {
    const user = await makeUser()
    const config = await makeConfig(user)
    for (const name of ['Shop', 'Blog']) {
      const project = await makeProject(user, name, config)
      const architecture = await Architecture.findByOrFail('projectId', project.id)
      await architecture.related('diagrams').create({
        title: `${name} classes`,
        kind: 'class',
        position: 0,
        content: { kind: 'class', classes: [], relations: [] },
      })
    }

    const shown = await client.get(`/agent-configs/${config.id}`).headers(json).loginAs(user)
    assert.deepEqual(
      shown.body().config.diagrams.map((diagram: { project: string }) => diagram.project),
      ['Shop', 'Blog'],
    )
  })
})

test.group('Shared agent configs - the latest generation', (group) => {
  group.each.setup(() => testUtils.db().withGlobalTransaction())

  const latest = (client: Client, user: User, path: string) =>
    client.get(`${path}/generations/latest`).headers(json).loginAs(user)

  test('never answers the files of another project', async ({ client, assert }) => {
    const user = await makeUser()
    const config = await makeConfig(user)
    const shop = await makeProject(user, 'Shop', config)
    const blog = await makeProject(user, 'Blog', config)
    const [ofShop, ofBlog] = await generate(client, user, config.id)

    const shared = await latest(client, user, `/agent-configs/${config.id}`)
    shared.assertStatus(409)
    assert.equal(shared.body().error.reason, 'project_required')
    assert.deepEqual(shared.body().error.projects, [
      { id: shop.id, name: 'Shop' },
      { id: blog.id, name: 'Blog' },
    ])
    assert.include(shared.body().error.message, 'coreloom-uml pull --project <id>')

    const byProject = await latest(client, user, `/projects/${shop.id}/agent-config`)
    assert.equal(byProject.body().generation.id, ofShop?.id)
    assert.equal(byProject.body().generation.projectId, shop.id)

    // Blog was generated last, then left: the conventions alone are now Shop's.
    ;(await link(client, user, blog.id, null)).assertStatus(200)
    const alone = await latest(client, user, `/agent-configs/${config.id}`)
    assert.equal(alone.body().generation.id, ofShop?.id)
    ;(await latest(client, user, `/projects/${blog.id}/agent-config`)).assertStatus(404)

    // Outside any project, nothing was made yet.
    ;(await link(client, user, shop.id, null)).assertStatus(200)
    ;(await latest(client, user, `/agent-configs/${config.id}`)).assertStatus(404)

    // Linked again, a project finds its files again.
    ;(await link(client, user, blog.id, config.id)).assertStatus(200)
    const again = await latest(client, user, `/agent-configs/${config.id}`)
    assert.equal(again.body().generation.id, ofBlog?.id)
  })

  test('a project follows the conventions it has now', async ({ client, assert }) => {
    const user = await makeUser()
    const first = await makeConfig(user, 'First')
    const second = await makeConfig(user, 'Second')
    const shop = await makeProject(user, 'Shop', first)
    await generate(client, user, first.id)

    ;(await link(client, user, shop.id, second.id)).assertStatus(200)
    ;(await latest(client, user, `/projects/${shop.id}/agent-config`)).assertStatus(404)
    const [made] = await generate(client, user, second.id)
    const now = await latest(client, user, `/projects/${shop.id}/agent-config`)
    assert.equal(now.body().generation.id, made?.id)
    assert.equal(now.body().generation.agentConfigId, second.id)
  })
})

/* Outside the global transaction: one connection could not show two transactions waiting. */
test.group('Shared agent configs - at once', () => {
  test('a link and a generation launched together both succeed', async ({ assert, cleanup }) => {
    const user = await makeUser()
    cleanup(() => user.delete())
    const config = await makeConfig(user)
    await makeProject(user, 'Shop', config)
    const blog = await makeProject(user, 'Blog')

    for (let round = 0; round < 5; round += 1) {
      const [linked, generated] = await Promise.all([
        setProjectAgentConfig(blog.id, round % 2 ? null : config.id, user),
        createGenerations(config.id, user),
      ])
      assert.property(linked, 'project')
      assert.isNotNull(generated)
    }
  })

  test('a project and its conventions deleted together never wait on each other', async ({
    cleanup,
  }) => {
    const user = await makeUser()
    cleanup(() => user.delete())
    for (let round = 0; round < 40; round += 1) {
      const config = await makeConfig(user)
      const project = await makeProject(user, 'Shop', config)
      await createGenerations(config.id, user)
      // A deadlock is refused by PostgreSQL (40P01), which rejects one of the two.
      await Promise.all([
        deleteProject(await Project.findOrFail(project.id)),
        deleteAgentConfig(await AgentConfig.findOrFail(config.id)),
      ])
    }
  })
})
