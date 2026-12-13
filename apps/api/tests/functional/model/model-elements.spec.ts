import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { MODEL_LIMITS } from '@coreloom-uml/uml'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { ModelCodeLinkMatch } from '#app/model/constants/model'
import ModelElement from '#app/model/models/model-element'
import ModelElementCodeLink from '#app/model/models/model-element-code-link'
import ModelRelation from '#app/model/models/model-relation'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }

async function setup(email: string, enabled = true) {
  const user = await User.create({ email, password: 'a-very-strong-passphrase' })
  if (enabled) await updateFlag(FeatureFlagKey.ArchitectureModel, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  return { user, project }
}

type Problem = { code: string; key?: string }

const codes = (body: { error: { problems: Problem[] } }) =>
  body.error.problems.map((problem) => problem.code)

async function elementCount(projectId: number): Promise<number> {
  const rows = await db.from('model_elements').where('project_id', projectId).count('* as total')
  return Number(rows[0].total)
}

/** Adds an element through the route and answers its id; the request must succeed. */
async function addElement(
  client: ApiClient,
  user: User,
  project: Project,
  fields: Record<string, unknown>,
): Promise<number> {
  const created = await client
    .post(`/projects/${project.id}/model/elements`)
    .headers(json)
    .loginAs(user)
    .json({ label: String(fields.key), ...fields })
  created.assertStatus(201)
  return created.body().element.id
}

test.group('Model elements', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('answers 404 on every route while the flag is off', async ({ client }) => {
    const { user, project } = await setup('model-off@example.com', false)
    const element = await ModelElement.create({
      projectId: project.id,
      userId: user.id,
      key: 'shop',
      kind: 'system',
      label: 'Shop',
      status: 'current',
      external: false,
      tags: [],
      links: [],
    })
    const relation = await ModelRelation.create({
      projectId: project.id,
      userId: user.id,
      fromId: element.id,
      toId: element.id,
      label: '',
    })
    const base = `/projects/${project.id}/model`
    const elementUrl = `${base}/elements/${element.id}`
    const relationUrl = `${base}/relations/${relation.id}`

    ;(await client.get(base).headers(json).loginAs(user)).assertStatus(404)
    const created = await client
      .post(`${base}/elements`)
      .headers(json)
      .loginAs(user)
      .json({ key: 'api', kind: 'system', label: 'A' })
    created.assertStatus(404)
    ;(await client.patch(elementUrl).headers(json).loginAs(user).json({ label: 'B' })).assertStatus(
      404,
    )
    ;(await client.delete(elementUrl).headers(json).loginAs(user)).assertStatus(404)
    const related = await client
      .post(`${base}/relations`)
      .headers(json)
      .loginAs(user)
      .json({ fromId: element.id, toId: element.id })
    related.assertStatus(404)
    ;(
      await client.patch(relationUrl).headers(json).loginAs(user).json({ label: 'x' })
    ).assertStatus(404)
    ;(await client.delete(relationUrl).headers(json).loginAs(user)).assertStatus(404)
  })

  test('creates, reads whole, changes and deletes elements', async ({ client, assert }) => {
    const { user, project } = await setup('model-crud@example.com')
    const base = `/projects/${project.id}/model`

    const system = await client.post(`${base}/elements`).headers(json).loginAs(user).json({
      key: 'shop',
      kind: 'system',
      label: '  Shop  ',
    })
    system.assertStatus(201)
    system.assertBodyContains({
      element: {
        projectId: project.id,
        key: 'shop',
        kind: 'system',
        parentId: null,
        label: 'Shop',
        description: null,
        external: false,
        shape: null,
        status: 'current',
        tags: [],
        links: [],
      },
    })
    const shopId = system.body().element.id

    const container = await client
      .post(`${base}/elements`)
      .headers(json)
      .loginAs(user)
      .json({
        key: 'api',
        kind: 'container',
        parentId: shopId,
        label: 'API',
        description: 'Serves the shop.',
        technology: 'AdonisJS',
        shape: 'box',
        status: 'planned',
        owner: 'Core team',
        tags: ['backend'],
        links: [{ label: 'Repository', url: 'https://example.com/api' }],
      })
    container.assertStatus(201)
    const apiId = container.body().element.id
    assert.equal(container.body().element.parentId, shopId)
    assert.isString(container.body().element.createdAt)

    const read = await client.get(base).headers(json).loginAs(user)
    read.assertStatus(200)
    assert.deepEqual(
      read.body().elements.map((element: { id: number; key: string }) => [element.id, element.key]),
      [
        [shopId, 'shop'],
        [apiId, 'api'],
      ],
    )
    assert.deepEqual(read.body().relations, [])
    assert.deepEqual(read.body().elements[1].links, [
      { label: 'Repository', url: 'https://example.com/api' },
    ])

    const patched = await client
      .patch(`${base}/elements/${apiId}`)
      .headers(json)
      .loginAs(user)
      .json({ label: 'Shop API', description: null, technology: '', tags: [] })
    patched.assertStatus(200)
    patched.assertBodyContains({
      element: {
        id: apiId,
        key: 'api',
        label: 'Shop API',
        description: null,
        technology: null,
        owner: 'Core team',
        status: 'planned',
        tags: [],
        parentId: shopId,
      },
    })

    const rekeyed = await client
      .patch(`${base}/elements/${apiId}`)
      .headers(json)
      .loginAs(user)
      .json({ key: 'backend' })
    rekeyed.assertStatus(200)
    assert.equal(rekeyed.body().element.key, 'api')

    ;(await client.delete(`${base}/elements/${apiId}`).headers(json).loginAs(user)).assertStatus(
      204,
    )
    assert.isNull(await ModelElement.find(apiId))
  })

  test("reads another account's project and its elements as 404", async ({ client }) => {
    const { user: owner, project } = await setup('model-owner@example.com')
    const { user: stranger } = await setup('model-stranger@example.com')
    const elementId = await addElement(client, owner, project, { key: 'shop', kind: 'system' })
    const base = `/projects/${project.id}/model`

    ;(await client.get(base).headers(json).loginAs(stranger)).assertStatus(404)
    const created = await client
      .post(`${base}/elements`)
      .headers(json)
      .loginAs(stranger)
      .json({ key: 'mine', kind: 'system', label: 'Mine' })
    created.assertStatus(404)
    const patched = await client
      .patch(`${base}/elements/${elementId}`)
      .headers(json)
      .loginAs(stranger)
      .json({ label: 'Mine' })
    patched.assertStatus(404)
    ;(
      await client.delete(`${base}/elements/${elementId}`).headers(json).loginAs(stranger)
    ).assertStatus(404)
  })

  test('reads an element of another project as 404', async ({ client, assert }) => {
    const { user, project } = await setup('model-two-projects@example.com')
    const other = await Project.create({ userId: user.id, name: 'Other', description: null })
    const elementId = await addElement(client, user, other, { key: 'shop', kind: 'system' })
    const base = `/projects/${project.id}/model`

    const patched = await client
      .patch(`${base}/elements/${elementId}`)
      .headers(json)
      .loginAs(user)
      .json({ label: 'Moved' })
    patched.assertStatus(404)
    ;(
      await client.delete(`${base}/elements/${elementId}`).headers(json).loginAs(user)
    ).assertStatus(404)
    assert.equal((await ModelElement.findOrFail(elementId)).label, 'shop')
  })

  test('refuses parents of the wrong kind with the problems', async ({ client, assert }) => {
    const { user, project } = await setup('model-parents@example.com')
    const base = `/projects/${project.id}/model/elements`
    const shopId = await addElement(client, user, project, { key: 'shop', kind: 'system' })
    const apiId = await addElement(client, user, project, {
      key: 'api',
      kind: 'container',
      parentId: shopId,
    })

    const containerInContainer = await client
      .post(base)
      .headers(json)
      .loginAs(user)
      .json({ key: 'worker', kind: 'container', label: 'Worker', parentId: apiId })
    containerInContainer.assertStatus(422)
    containerInContainer.assertBodyContains({
      error: {
        message: 'This model is not valid.',
        problems: [{ code: 'parent_kind', key: 'worker', severity: 'error' }],
      },
    })

    const componentInSystem = await client
      .post(base)
      .headers(json)
      .loginAs(user)
      .json({ key: 'orders', kind: 'component', label: 'Orders', parentId: shopId })
    componentInSystem.assertStatus(422)
    assert.deepEqual(codes(componentInSystem.body()), ['parent_kind'])

    const otherProject = await Project.create({ userId: user.id, name: 'Other', description: null })
    const foreignId = await addElement(client, user, otherProject, { key: 'erp', kind: 'system' })
    const foreignParent = await client
      .post(base)
      .headers(json)
      .loginAs(user)
      .json({ key: 'billing', kind: 'container', label: 'Billing', parentId: foreignId })
    foreignParent.assertStatus(422)
    assert.deepEqual(codes(foreignParent.body()), ['parent_missing'])
    assert.equal(await elementCount(project.id), 2)
  })

  test('refuses a cycle made through PATCH parentId', async ({ client, assert }) => {
    const { user, project } = await setup('model-cycle@example.com')
    const base = `/projects/${project.id}/model/elements`
    const apiId = await addElement(client, user, project, { key: 'api', kind: 'container' })
    const ordersId = await addElement(client, user, project, {
      key: 'orders',
      kind: 'component',
      parentId: apiId,
    })

    const cycle = await client
      .patch(`${base}/${apiId}`)
      .headers(json)
      .loginAs(user)
      .json({ parentId: ordersId })
    cycle.assertStatus(422)
    assert.includeMembers(codes(cycle.body()), ['parent_cycle', 'parent_kind'])
    assert.isNull((await ModelElement.findOrFail(apiId)).parentId)

    const own = await client
      .patch(`${base}/${apiId}`)
      .headers(json)
      .loginAs(user)
      .json({ parentId: apiId })
    own.assertStatus(422)
    assert.include(codes(own.body()), 'parent_cycle')
  })

  test('refuses a duplicate key and a key that is not an identifier', async ({
    client,
    assert,
  }) => {
    const { user, project } = await setup('model-keys@example.com')
    const base = `/projects/${project.id}/model/elements`
    await addElement(client, user, project, { key: 'api', kind: 'container' })

    const duplicate = await client
      .post(base)
      .headers(json)
      .loginAs(user)
      .json({ key: 'api', kind: 'system', label: 'Another' })
    duplicate.assertStatus(422)
    assert.include(codes(duplicate.body()), 'duplicate_key')

    // Keys are case-sensitive, as Mermaid ids are.
    await addElement(client, user, project, { key: 'Api', kind: 'system' })

    for (const key of ['web app', '1api', 'a.b', 'title', 'k'.repeat(MODEL_LIMITS.keyLength + 1)]) {
      const refused = await client
        .post(base)
        .headers(json)
        .loginAs(user)
        .json({ key, kind: 'system', label: 'Bad' })
      refused.assertStatus(422)
      assert.deepEqual(codes(refused.body()), ['invalid_key'], key)
    }
  })

  test('refuses values outside their bounds before the model is read', async ({ client }) => {
    const { user, project } = await setup('model-bounds@example.com')
    const base = `/projects/${project.id}/model/elements`

    for (const fields of [
      { kind: 'service' },
      { label: '   ' },
      { status: 'retired' },
      { links: [{ url: 'ftp://example.com' }] },
      { tags: Array.from({ length: MODEL_LIMITS.tags + 1 }, (_, index) => `t${index}`) },
    ]) {
      const refused = await client
        .post(base)
        .headers(json)
        .loginAs(user)
        .json({ key: 'api', kind: 'system', label: 'API', ...fields })
      refused.assertStatus(422)
    }
  })

  test('deletes the relations and code links of a deleted element', async ({ client, assert }) => {
    const { user, project } = await setup('model-delete@example.com')
    const shopId = await addElement(client, user, project, { key: 'shop', kind: 'system' })
    const apiId = await addElement(client, user, project, {
      key: 'api',
      kind: 'container',
      parentId: shopId,
    })
    const webId = await addElement(client, user, project, { key: 'web', kind: 'container' })
    const relation = await client
      .post(`/projects/${project.id}/model/relations`)
      .headers(json)
      .loginAs(user)
      .json({ fromId: webId, toId: apiId, label: 'Calls' })
    relation.assertStatus(201)
    const link = await ModelElementCodeLink.create({
      modelElementId: shopId,
      projectId: project.id,
      userId: user.id,
      codeKeyPattern: 'app:apps/api',
      match: ModelCodeLinkMatch.Exact,
    })

    const deleted = await client
      .delete(`/projects/${project.id}/model/elements/${shopId}`)
      .headers(json)
      .loginAs(user)
    deleted.assertStatus(204)
    assert.isNull(await ModelElementCodeLink.find(link.id))
    assert.isNull((await ModelElement.findOrFail(apiId)).parentId)

    ;(
      await client
        .delete(`/projects/${project.id}/model/elements/${apiId}`)
        .headers(json)
        .loginAs(user)
    ).assertStatus(204)
    assert.isNull(await ModelRelation.find(relation.body().relation.id))
    assert.isNotNull(await ModelElement.find(webId))
  })

  test('deleting the project deletes its model', async ({ client, assert }) => {
    const { user, project } = await setup('model-project-delete@example.com')
    const shopId = await addElement(client, user, project, { key: 'shop', kind: 'system' })
    const apiId = await addElement(client, user, project, {
      key: 'api',
      kind: 'container',
      parentId: shopId,
    })
    await ModelRelation.create({
      projectId: project.id,
      userId: user.id,
      fromId: apiId,
      toId: shopId,
      label: '',
    })
    await ModelElementCodeLink.create({
      modelElementId: apiId,
      projectId: project.id,
      userId: user.id,
      codeKeyPattern: 'apps/api/',
      match: ModelCodeLinkMatch.Prefix,
    })

    ;(await client.delete(`/projects/${project.id}`).headers(json).loginAs(user)).assertStatus(204)
    for (const table of ['model_elements', 'model_relations', 'model_element_code_links']) {
      const left = await db.from(table).where('project_id', project.id).count('* as total')
      assert.equal(Number(left[0].total), 0, table)
    }
  })

  test('answers 409 past the elements of a project', async ({ client, assert }) => {
    const { user, project } = await setup('model-full@example.com')
    await db.rawQuery(
      `insert into model_elements (project_id, user_id, key, kind, label, created_at, updated_at)
       select ?, ?, 'k' || g, 'system', 'System ' || g, now(), now()
       from generate_series(1, ?) g`,
      [project.id, user.id, MODEL_LIMITS.elements],
    )

    const refused = await client
      .post(`/projects/${project.id}/model/elements`)
      .headers(json)
      .loginAs(user)
      .json({ key: 'one_more', kind: 'system', label: 'One more' })
    refused.assertStatus(409)
    assert.equal(await elementCount(project.id), MODEL_LIMITS.elements)
  })
})
