import db from '@adonisjs/lucid/services/db'
import { test } from '@japa/runner'
import { ModelCodeLinkMatch } from '#app/model/constants/model'
import ModelElement from '#app/model/models/model-element'
import ModelElementCodeLink from '#app/model/models/model-element-code-link'
import ModelRelation from '#app/model/models/model-relation'
import { readProjectModel } from '#app/model/services/model-rows'
import Project from '#app/projects/models/project'
import { PgErrorCode } from '#app/shared/database/pg-error'
import User from '#app/users/models/user'
import ProjectConstraints from '#database/migrations/1736100000004_add-model-project-constraints'
import ProposalItems from '#database/migrations/1736200000001_create-architecture-proposal-items-table'
import ProposalRefusals from '#database/migrations/1736200000002_create-architecture-proposal-refusals-table'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

/*
 * The database's own guard on the model: rows written without `model-writes.ts` (straight
 * through Lucid here) still cannot reach an element of another project.
 */

async function setup(email: string) {
  const user = await User.create({ email, password: 'a-very-strong-passphrase' })
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  const other = await Project.create({ userId: user.id, name: 'Other', description: null })
  return { user, project, other }
}

function element(project: Project, key: string, parentId: number | null = null) {
  return ModelElement.create({
    projectId: project.id,
    userId: project.userId,
    key,
    kind: 'system',
    label: key,
    parentId,
    status: 'current',
    external: false,
    tags: [],
    links: [],
  })
}

/** The error code of `write`, run in a savepoint so a refusal leaves the test transaction usable. */
async function errorCode(write: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await db.transaction(async () => {
      await write()
    })
    return undefined
  } catch (error) {
    return error instanceof Error && 'code' in error ? String(error.code) : 'unknown'
  }
}

test.group('Model constraints', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('refuses references to an element of another project', async ({ assert }) => {
    const { project, other } = await setup('constraints-refuse@example.com')
    const api = await element(project, 'api')
    const erp = await element(other, 'erp')

    assert.equal(
      await errorCode(() => element(project, 'web', erp.id)),
      PgErrorCode.ForeignKeyViolation,
    )
    const relation = (toId: number) =>
      ModelRelation.create({
        projectId: project.id,
        userId: project.userId,
        fromId: api.id,
        toId,
        label: '',
      })
    assert.equal(await errorCode(() => relation(erp.id)), PgErrorCode.ForeignKeyViolation)
    assert.isUndefined(await errorCode(() => relation(api.id)))
    assert.equal(
      await errorCode(() =>
        ModelElementCodeLink.create({
          modelElementId: erp.id,
          projectId: project.id,
          userId: project.userId,
          codeKeyPattern: 'app:apps/api',
          match: ModelCodeLinkMatch.Exact,
        }),
      ),
      PgErrorCode.ForeignKeyViolation,
    )
  })

  test('deleting a parent empties only parent_id and cascades to the rest', async ({ assert }) => {
    const { project } = await setup('constraints-delete@example.com')
    const shop = await element(project, 'shop')
    const api = await element(project, 'api', shop.id)
    const relation = await ModelRelation.create({
      projectId: project.id,
      userId: project.userId,
      fromId: api.id,
      toId: shop.id,
      label: '',
    })

    await shop.delete()

    const orphan = await ModelElement.findOrFail(api.id)
    assert.isNull(orphan.parentId)
    assert.equal(orphan.projectId, project.id)
    assert.isNull(await ModelRelation.find(relation.id))
  })

  test('the migration goes down and up again', async ({ assert }) => {
    const { project, other } = await setup('constraints-down@example.com')
    const erp = await element(other, 'erp')
    const migration = () => new ProjectConstraints(db.connection(), 'add-model-project-constraints')
    /*
     * Later migrations reference `(project_id, id)` of `model_elements`: they go down first and
     * up again after, in the order a real rollback and migration would run them.
     */
    const later = [
      () => new ProposalRefusals(db.connection(), 'create-architecture-proposal-refusals-table'),
      () => new ProposalItems(db.connection(), 'create-architecture-proposal-items-table'),
    ]

    for (const dependent of later) await dependent().execDown()
    await migration().execDown()
    // Back to single-column keys: a parent of another project gets through.
    assert.isUndefined(await errorCode(() => element(project, 'web', erp.id)))
    await ModelElement.query().where('projectId', project.id).delete()

    await migration().execUp()
    for (const dependent of [...later].reverse()) await dependent().execUp()
    assert.equal(
      await errorCode(() => element(project, 'web', erp.id)),
      PgErrorCode.ForeignKeyViolation,
    )
  })
})

test.group('Model read', () => {
  // No global transaction here, so the read opens its own `REPEATABLE READ` transaction.
  test('reads a model from its own repeatable-read transaction', async ({ assert }) => {
    assert.deepEqual(await readProjectModel(0), { elements: [], relations: [] })
  })
})
