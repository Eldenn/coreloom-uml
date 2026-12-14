import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { keysChangedSince, projectModelRevision } from '#app/model/services/model-rows'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }

async function setup(email: string) {
  const user = await User.create({ email, password: 'a-very-strong-passphrase' })
  await updateFlag(FeatureFlagKey.ArchitectureModel, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  return { user, project }
}

type ElementBody = { id: number; key: string; revision: number }

async function create(client: ApiClient, user: User, project: Project, key: string) {
  const created = await client
    .post(`/projects/${project.id}/model/elements`)
    .headers(json)
    .loginAs(user)
    .json({ key, kind: 'system', label: key })
  created.assertStatus(201)
  return created.body().element as ElementBody
}

async function patch(client: ApiClient, user: User, project: Project, id: number, body: object) {
  const patched = await client
    .patch(`/projects/${project.id}/model/elements/${id}`)
    .headers(json)
    .loginAs(user)
    .json(body)
  patched.assertStatus(200)
  return patched.body().element as ElementBody
}

async function readRevision(client: ApiClient, user: User, project: Project) {
  const read = await client.get(`/projects/${project.id}/model`).headers(json).loginAs(user)
  read.assertStatus(200)
  return read.body().modelRevision as number | null
}

test.group('Model revision', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('grows on every create and update, not on a change that changes nothing', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('revision-grows@example.com')
    assert.isNull(await readRevision(client, user, project))
    assert.isNull(await projectModelRevision(project.id))

    const shop = await create(client, user, project, 'shop')
    const erp = await create(client, user, project, 'erp')
    assert.isAbove(erp.revision, shop.revision)
    assert.equal(await readRevision(client, user, project), erp.revision)

    const renamed = await patch(client, user, project, shop.id, { label: 'Web shop' })
    assert.isAbove(renamed.revision, erp.revision)
    assert.equal(await readRevision(client, user, project), renamed.revision)
    assert.equal(await projectModelRevision(project.id), renamed.revision)

    const same = await patch(client, user, project, shop.id, { label: 'Web shop' })
    assert.equal(same.revision, renamed.revision)

    const read = await client.get(`/projects/${project.id}/model`).headers(json).loginAs(user)
    assert.deepEqual(
      read.body().elements.map((element: ElementBody) => [element.key, element.revision]),
      [
        ['shop', renamed.revision],
        ['erp', erp.revision],
      ],
    )
  })

  test("a write to another project leaves this project's revision as it was", async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('revision-mine@example.com')
    const other = await setup('revision-other@example.com')
    const shop = await create(client, user, project, 'shop')
    const before = await readRevision(client, user, project)
    assert.equal(before, shop.revision)

    const foreign = await create(client, other.user, other.project, 'shop')
    await patch(client, other.user, other.project, foreign.id, { label: 'Elsewhere' })

    assert.equal(await readRevision(client, user, project), before)
    assert.deepEqual(await keysChangedSince(project.id, before ?? 0), [])
  })

  test('lists the keys changed after a revision', async ({ client, assert }) => {
    const { user, project } = await setup('revision-since@example.com')
    const shop = await create(client, user, project, 'shop')
    const api = await create(client, user, project, 'api')
    const loaded = api.revision

    assert.deepEqual(await keysChangedSince(project.id, 0), ['api', 'shop'])
    assert.deepEqual(await keysChangedSince(project.id, shop.revision), ['api'])
    assert.deepEqual(await keysChangedSince(project.id, loaded), [])

    await patch(client, user, project, shop.id, { description: 'Sells things.' })
    await create(client, user, project, 'erp')
    assert.deepEqual(await keysChangedSince(project.id, loaded), ['erp', 'shop'])

    const deleted = await client
      .delete(`/projects/${project.id}/model/elements/${api.id}`)
      .headers(json)
      .loginAs(user)
    deleted.assertStatus(204)
    assert.deepEqual(await keysChangedSince(project.id, 0), ['erp', 'shop'])
  })

  test('gives the children of a deleted element a new revision', async ({ client, assert }) => {
    const { user, project } = await setup('revision-orphans@example.com')
    const shop = await create(client, user, project, 'shop')
    const api = await client
      .post(`/projects/${project.id}/model/elements`)
      .headers(json)
      .loginAs(user)
      .json({ key: 'api', kind: 'container', label: 'API', parentId: shop.id })
    api.assertStatus(201)
    const erp = await create(client, user, project, 'erp')
    const loaded = erp.revision

    const deleted = await client
      .delete(`/projects/${project.id}/model/elements/${shop.id}`)
      .headers(json)
      .loginAs(user)
    deleted.assertStatus(204)

    assert.deepEqual(await keysChangedSince(project.id, loaded), ['api'])
    const read = await client.get(`/projects/${project.id}/model`).headers(json).loginAs(user)
    const orphan = read
      .body()
      .elements.find((element: ElementBody) => element.key === 'api') as ElementBody & {
      parentId: number | null
      updatedAt: string
    }
    assert.isNull(orphan.parentId)
    assert.isAbove(orphan.revision, loaded)
    assert.equal(read.body().modelRevision, orphan.revision)
    assert.notEqual(orphan.updatedAt, api.body().element.updatedAt)
  })
})
