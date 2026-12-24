import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import Project from '#app/projects/models/project'
import { REQUIREMENT_LIMITS } from '#app/requirements/constants/requirement'
import Requirement from '#app/requirements/models/requirement'
import { createRequirement } from '#app/requirements/services/requirement-writes'
import User from '#app/users/models/user'
import AddFunctionalCategory from '#database/migrations/1736510000000_add-functional-requirement-category'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { committedProject, whileProjectLocked } from '#tests/helpers/project-lock'

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }

async function setup(email: string, enabled = true) {
  const user = await User.create({ email, password: 'a-very-strong-passphrase' })
  if (enabled) await updateFlag(FeatureFlagKey.DesignRecords, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  return { user, project }
}

const body = {
  category: 'availability',
  priority: 'should',
  statement: '  Checkout stays up when the mail provider is down.  ',
}

test.group('Requirements', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('answers 404 while the flag is off', async ({ client }) => {
    const { user, project } = await setup('req-off@example.com', false)
    const base = `/projects/${project.id}/requirements`

    ;(await client.get(base).headers(json).loginAs(user)).assertStatus(404)
    ;(await client.post(base).headers(json).loginAs(user).json(body)).assertStatus(404)
  })

  test('creates, lists the musts first, changes and deletes', async ({ client, assert }) => {
    const { user, project } = await setup('req-crud@example.com')
    const base = `/projects/${project.id}/requirements`

    const created = await client.post(base).headers(json).loginAs(user).json(body)
    created.assertStatus(201)
    created.assertBodyContains({
      requirement: {
        projectId: project.id,
        statement: 'Checkout stays up when the mail provider is down.',
        measure: null,
      },
    })
    const { id } = created.body().requirement
    const must = await client.post(base).headers(json).loginAs(user).json({
      category: 'performance',
      priority: 'must',
      statement: 'Fast.',
      measure: 'p95 300 ms',
    })
    must.assertStatus(201)

    const listed = await client.get(base).headers(json).loginAs(user)
    listed.assertStatus(200)
    assert.deepEqual(
      listed.body().data.map((item: { priority: string }) => item.priority),
      ['must', 'should'],
    )
    assert.equal(listed.body().meta.total, 2)

    const updated = await client
      .patch(`/requirements/${id}`)
      .headers(json)
      .loginAs(user)
      .json({ priority: 'must', measure: '99.9 % a month' })
    updated.assertStatus(200)
    updated.assertBodyContains({
      requirement: { id, priority: 'must', measure: '99.9 % a month', category: 'availability' },
    })

    const shown = await client.get(`/projects/${project.id}`).headers(json).loginAs(user)
    shown.assertBodyContains({ project: { requirementCount: 2, decisionCount: 0 } })

    ;(await client.delete(`/requirements/${id}`).headers(json).loginAs(user)).assertStatus(204)
    assert.isNull(await Requirement.find(id))
  })

  test('refuses an unknown category and an empty statement', async ({ client }) => {
    const { user, project } = await setup('req-invalid@example.com')
    const base = `/projects/${project.id}/requirements`

    const category = await client
      .post(base)
      .headers(json)
      .loginAs(user)
      .json({ ...body, category: 'speed' })
    category.assertStatus(422)
    const statement = await client
      .post(base)
      .headers(json)
      .loginAs(user)
      .json({ ...body, statement: '   ' })
    statement.assertStatus(422)
  })

  test("reads someone else's project and requirement as 404", async ({ client }) => {
    const { project } = await setup('req-owner@example.com')
    const { user: stranger } = await setup('req-stranger@example.com')
    const requirement = await Requirement.create({
      projectId: project.id,
      userId: project.userId,
      category: 'cost',
      priority: 'must',
      statement: 'Cheap.',
      measure: null,
    })

    const base = `/projects/${project.id}/requirements`
    ;(await client.get(base).headers(json).loginAs(stranger)).assertStatus(404)
    ;(await client.post(base).headers(json).loginAs(stranger).json(body)).assertStatus(404)
    const patched = await client
      .patch(`/requirements/${requirement.id}`)
      .headers(json)
      .loginAs(stranger)
      .json({ statement: 'Mine now.' })
    patched.assertStatus(404)
    const deleted = await client
      .delete(`/requirements/${requirement.id}`)
      .headers(json)
      .loginAs(stranger)
    deleted.assertStatus(404)
  })

  test('answers 409 past the limit of a project', async ({ client }) => {
    const { user, project } = await setup('req-full@example.com')
    await Requirement.createMany(
      Array.from({ length: REQUIREMENT_LIMITS.perProject }, (_, index) => ({
        projectId: project.id,
        userId: user.id,
        category: 'constraint' as const,
        priority: 'should' as const,
        statement: `Constraint ${index}`,
        measure: null,
      })),
    )

    const response = await client
      .post(`/projects/${project.id}/requirements`)
      .headers(json)
      .loginAs(user)
      .json(body)
    response.assertStatus(409)
  })

  test('goes with its project', async ({ client, assert }) => {
    const { user, project } = await setup('req-cascade@example.com')
    const created = await client
      .post(`/projects/${project.id}/requirements`)
      .headers(json)
      .loginAs(user)
      .json(body)

    ;(await client.delete(`/projects/${project.id}`).headers(json).loginAs(user)).assertStatus(204)
    assert.isNull(await Requirement.find(created.body().requirement.id))
  })

  test('removes control and bidi characters from what it stores', async ({ client }) => {
    const { user, project } = await setup('req-invisible@example.com')
    const base = `/projects/${project.id}/requirements`

    const created = await client.post(base).headers(json).loginAs(user).json({
      category: 'functional',
      priority: 'must',
      statement: '\u200B Only the\u202E owner\u2066 sees\u0007 it.\uFEFF',
      measure: 'never\u200F',
    })
    created.assertStatus(201)
    created.assertBodyContains({
      requirement: { statement: 'Only the owner sees it.', measure: 'never' },
    })

    const changed = await client
      .patch(`/requirements/${created.body().requirement.id}`)
      .headers(json)
      .loginAs(user)
      .json({ statement: 'Owner\u202Eonly.' })
    changed.assertBodyContains({ requirement: { statement: 'Owneronly.' } })

    // Nothing but invisible characters is an empty statement.
    const empty = await client
      .post(base)
      .headers(json)
      .loginAs(user)
      .json({ ...body, statement: '\u200B\u202E\u2066' })
    empty.assertStatus(422)
  })

  test('takes the functional category, on creation and on change', async ({ client, assert }) => {
    const { user, project } = await setup('req-functional@example.com')
    const base = `/projects/${project.id}/requirements`

    const created = await client.post(base).headers(json).loginAs(user).json({
      category: 'functional',
      priority: 'must',
      statement: 'Only the owner sees a private architecture.',
    })
    created.assertStatus(201)
    created.assertBodyContains({ requirement: { category: 'functional' } })

    const other = await client.post(base).headers(json).loginAs(user).json(body)
    const changed = await client
      .patch(`/requirements/${other.body().requirement.id}`)
      .headers(json)
      .loginAs(user)
      .json({ category: 'functional' })
    changed.assertStatus(200)
    changed.assertBodyContains({ requirement: { category: 'functional' } })

    const listed = await client.get(base).headers(json).loginAs(user)
    assert.deepEqual(
      listed.body().data.map((item: { category: string }) => item.category),
      ['functional', 'functional'],
    )
  })
})

test.group('Requirements - two writers at once', () => {
  test('two requirements created at once at 499 make one', async ({ assert, cleanup }) => {
    const { project, remove } = await committedProject('req-last-place@example.com')
    cleanup(remove)
    await Requirement.createMany(
      Array.from({ length: 499 }, (_, index) => ({
        projectId: project.id,
        userId: project.userId,
        category: 'constraint' as const,
        priority: 'should' as const,
        statement: `Constraint ${index}`,
        measure: null,
      })),
    )

    const create = () =>
      createRequirement(project, {
        category: 'availability',
        priority: 'should',
        statement: 'Checkout stays up when the mail provider is down.',
      })
    const outcomes = await whileProjectLocked(project.id, create, create)
    assert.lengthOf(
      outcomes.filter((outcome) => outcome === 'full'),
      1,
    )
    assert.lengthOf(await Requirement.query().where('projectId', project.id), 500)
  })
})

/** The check Postgres keeps on `requirements.category`, as it prints it. */
async function categoryCheck(): Promise<string> {
  const result = await db.rawQuery(
    "SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = 'requirements_category_check'",
  )
  return result.rows[0].definition
}

function runMigration(direction: 'up' | 'down') {
  const migration = new AddFunctionalCategory(db.connection(), 'functional-category', false)
  return direction === 'up' ? migration.execUp() : migration.execDown()
}

test.group('Migration - the functional category', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('rolling back refuses while a functional requirement exists, then narrows the check', async ({
    assert,
  }) => {
    const { user, project } = await setup('req-functional-migration@example.com')
    const requirement = await Requirement.create({
      projectId: project.id,
      userId: user.id,
      category: 'functional',
      priority: 'must',
      statement: 'A project keeps its five most recent code maps.',
      measure: null,
    })

    await assert.rejects(() => runMigration('down'), /functional requirements exist/)
    assert.include(await categoryCheck(), "'functional'")
    assert.isNotNull(await Requirement.find(requirement.id))

    await requirement.delete()
    await runMigration('down')
    assert.notInclude(await categoryCheck(), "'functional'")
    assert.include(await categoryCheck(), "'constraint'")

    await runMigration('up')
    assert.include(await categoryCheck(), "'functional'")
  })
})
