import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { MODEL_LIMITS } from '@coreloom-uml/uml'
import { test } from '@japa/runner'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import ModelElement from '#app/model/models/model-element'
import ModelRelation from '#app/model/models/model-relation'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }

/** An account with the flag on, a project and two containers in it. */
async function setup(email: string) {
  const user = await User.create({ email, password: 'a-very-strong-passphrase' })
  await updateFlag(FeatureFlagKey.ArchitectureModel, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  const [web, api] = await Promise.all(
    ['web', 'api'].map((key) => element(project, key, 'container')),
  )
  return { user, project, web, api }
}

function element(project: Project, key: string, kind: 'system' | 'container') {
  return ModelElement.create({
    projectId: project.id,
    userId: project.userId,
    key,
    kind,
    label: key,
    status: 'current',
    external: false,
    tags: [],
    links: [],
  })
}

type Problem = { code: string }

const codes = (body: { error: { problems: Problem[] } }) =>
  body.error.problems.map((problem) => problem.code)

test.group('Model relations', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('creates, reads whole, changes and deletes relations', async ({ client, assert }) => {
    const { user, project, web, api } = await setup('relations-crud@example.com')
    const base = `/projects/${project.id}/model`

    const created = await client.post(`${base}/relations`).headers(json).loginAs(user).json({
      fromId: web.id,
      toId: api.id,
      label: 'Reads orders from',
      technology: 'JSON/HTTPS',
      interaction: 'sync',
    })
    created.assertStatus(201)
    created.assertBodyContains({
      relation: {
        projectId: project.id,
        fromId: web.id,
        toId: api.id,
        label: 'Reads orders from',
        technology: 'JSON/HTTPS',
        interaction: 'sync',
      },
    })
    const { id } = created.body().relation

    const unlabelled = await client
      .post(`${base}/relations`)
      .headers(json)
      .loginAs(user)
      .json({ fromId: api.id, toId: web.id })
    unlabelled.assertStatus(201)
    unlabelled.assertBodyContains({ relation: { label: '', technology: null, interaction: null } })

    const read = await client.get(base).headers(json).loginAs(user)
    read.assertStatus(200)
    assert.deepEqual(
      read.body().relations.map((relation: { id: number }) => relation.id),
      [id, unlabelled.body().relation.id],
    )
    assert.lengthOf(read.body().elements, 2)

    const patched = await client
      .patch(`${base}/relations/${id}`)
      .headers(json)
      .loginAs(user)
      .json({ label: 'Calls', technology: null, interaction: 'async', fromId: api.id })
    patched.assertStatus(200)
    patched.assertBodyContains({
      relation: {
        id,
        fromId: web.id,
        toId: api.id,
        label: 'Calls',
        technology: null,
        interaction: 'async',
      },
    })

    const cleared = await client
      .patch(`${base}/relations/${id}`)
      .headers(json)
      .loginAs(user)
      .json({ label: '' })
    cleared.assertStatus(200)
    assert.equal(cleared.body().relation.label, '')

    ;(await client.delete(`${base}/relations/${id}`).headers(json).loginAs(user)).assertStatus(200)
    assert.isNull(await ModelRelation.find(id))
  })

  test('refuses a relation to an element of another project', async ({ client, assert }) => {
    const { user, project, web } = await setup('relations-projects@example.com')
    const other = await Project.create({ userId: user.id, name: 'Other', description: null })
    const erp = await element(other, 'erp', 'system')

    const refused = await client
      .post(`/projects/${project.id}/model/relations`)
      .headers(json)
      .loginAs(user)
      .json({ fromId: web.id, toId: erp.id, label: 'Sends invoices to' })
    refused.assertStatus(422)
    refused.assertBodyContains({ error: { message: 'This model is not valid.' } })
    assert.deepEqual(codes(refused.body()), ['relation_end_missing'])
    const rows = await db.from('model_relations').where('from_id', web.id).count('* as total')
    assert.equal(Number(rows[0].total), 0)
  })

  test('refuses a duplicate relation', async ({ client, assert }) => {
    const { user, project, web, api } = await setup('relations-duplicate@example.com')
    const base = `/projects/${project.id}/model/relations`
    const body = { fromId: web.id, toId: api.id, label: 'Calls' }

    ;(await client.post(base).headers(json).loginAs(user).json(body)).assertStatus(201)
    const duplicate = await client.post(base).headers(json).loginAs(user).json(body)
    duplicate.assertStatus(422)
    assert.deepEqual(codes(duplicate.body()), ['duplicate_relation'])

    const otherLabel = await client
      .post(base)
      .headers(json)
      .loginAs(user)
      .json({ ...body, label: 'Also calls' })
    otherLabel.assertStatus(201)
    const renamed = await client
      .patch(`${base}/${otherLabel.body().relation.id}`)
      .headers(json)
      .loginAs(user)
      .json({ label: 'Calls' })
    renamed.assertStatus(422)
    assert.deepEqual(codes(renamed.body()), ['duplicate_relation'])
  })

  test("reads another project's relations as 404", async ({ client }) => {
    const { user, project, web, api } = await setup('relations-owner@example.com')
    const stranger = await setup('relations-stranger@example.com')
    const relation = await ModelRelation.create({
      projectId: project.id,
      userId: user.id,
      fromId: web.id,
      toId: api.id,
      label: '',
    })

    const ownBase = `/projects/${project.id}/model/relations`
    const created = await client
      .post(ownBase)
      .headers(json)
      .loginAs(stranger.user)
      .json({ fromId: web.id, toId: api.id, label: 'x' })
    created.assertStatus(404)
    const strangerPatch = await client
      .patch(`${ownBase}/${relation.id}`)
      .headers(json)
      .loginAs(stranger.user)
      .json({ label: 'Mine' })
    strangerPatch.assertStatus(404)

    // Through the stranger's own project: the relation is not one of its model.
    const strangerBase = `/projects/${stranger.project.id}/model/relations`
    const patched = await client
      .patch(`${strangerBase}/${relation.id}`)
      .headers(json)
      .loginAs(stranger.user)
      .json({ label: 'Mine' })
    patched.assertStatus(404)
    ;(
      await client.delete(`${strangerBase}/${relation.id}`).headers(json).loginAs(stranger.user)
    ).assertStatus(404)
    ;(
      await client.delete(`${ownBase}/${relation.id}`).headers(json).loginAs(stranger.user)
    ).assertStatus(404)
  })

  test('answers 409 past the relations of a project', async ({ client, assert }) => {
    const { user, project, web, api } = await setup('relations-full@example.com')
    await db.rawQuery(
      `insert into model_relations (project_id, user_id, from_id, to_id, label, created_at, updated_at)
       select ?, ?, ?, ?, 'r' || g, now(), now()
       from generate_series(1, ?) g`,
      [project.id, user.id, web.id, api.id, MODEL_LIMITS.relations],
    )

    const refused = await client
      .post(`/projects/${project.id}/model/relations`)
      .headers(json)
      .loginAs(user)
      .json({ fromId: api.id, toId: web.id, label: 'One more' })
    refused.assertStatus(409)
    const rows = await db
      .from('model_relations')
      .where('project_id', project.id)
      .count('* as total')
    assert.equal(Number(rows[0].total), MODEL_LIMITS.relations)
  })
})
