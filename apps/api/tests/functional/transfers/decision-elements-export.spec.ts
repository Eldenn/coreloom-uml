import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import Decision from '#app/decisions/models/decision'
import { withLinks } from '#app/decisions/services/decision-writes'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import ModelElement from '#app/model/models/model-element'
import { createElement } from '#app/model/services/model-writes'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { addView, architecture, c4, elementOf, json, ON, owner } from '#tests/helpers/model-views'

const OFF = { enabled: false, rollout: 0, rules: [] }

/** A decision naming a drawn element and one no view draws, then the export of its project. */
async function exported(client: Parameters<typeof owner>[0], email: string) {
  const { user, project } = await owner(client, email)
  await updateFlag(FeatureFlagKey.DesignRecords, ON, user)
  const linked = await architecture(client, user, project.id)
  const view = (
    await addView(
      client,
      user,
      linked.id,
      c4(
        [
          { id: 'api', label: 'API' },
          { id: 'db', label: 'Database' },
        ],
        [{ from: 'api', to: 'db', label: 'Reads' }],
      ),
    )
  ).diagram
  const undrawn = await createElement(project, { key: 'erp', kind: 'system', label: 'ERP' })
  if (!undrawn.ok) throw new Error('element not created')
  const db = await elementOf(project.id, 'db')
  const created = await client
    .post(`/projects/${project.id}/decisions`)
    .headers(json)
    .loginAs(user)
    .json({
      title: 'Where are orders kept?',
      options: [{ name: 'Postgres' }],
      elements: [db.id, undrawn.value.id],
      parts: [{ diagramId: view.id, type: 'relation', label: 'API → Database: Reads' }],
    })
  created.assertStatus(201)
  const file = await client.post('/exports').headers(json).loginAs(user).json({})
  file.assertStatus(200)
  return { user, view, db, erp: undrawn.value, bundle: file.body() }
}

function upload(client: Parameters<typeof owner>[0], user: User, bundle: unknown) {
  return client
    .post('/imports')
    .headers(json)
    .loginAs(user)
    .file('file', Buffer.from(JSON.stringify(bundle)), { filename: 'export.json' })
}

async function importer(email: string, { model = true } = {}) {
  const other = await User.create({ email, password: 'a-very-strong-passphrase' })
  await updateFlag(FeatureFlagKey.DesignRecords, ON, other)
  if (!model) await updateFlag(FeatureFlagKey.ArchitectureModel, OFF, other)
  return other
}

test.group('Export - the model elements a decision names', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('are written by the ref of the exported model, and name the same elements once imported', async ({
    client,
    assert,
  }) => {
    const { view, db, erp, bundle } = await exported(client, 'export-elements@example.com')
    const [decision] = bundle.projects[0].decisions
    // Its parts as they are; its elements by `ref`, the one no view draws included.
    assert.deepEqual(decision.parts, [
      { diagramRef: view.id, type: 'relation', label: 'API → Database: Reads' },
    ])
    assert.sameMembers(decision.elementRefs, [db.id, erp.id])
    const refs = bundle.projects[0].model.elements.map((element: { ref: number }) => element.ref)
    for (const ref of decision.elementRefs) assert.include(refs, ref)

    const other = await importer('import-elements@example.com')
    ;(await upload(client, other, bundle)).assertStatus(201)
    const copy = await Project.query().where('userId', other.id).firstOrFail()
    const [kept] = await withLinks(Decision.query().where('projectId', copy.id))
    assert.sameMembers(
      kept.elements.map((element) => element.key),
      ['db', 'erp'],
    )
    const own = await ModelElement.query().where('projectId', copy.id).select('id')
    assert.includeMembers(
      own.map((element) => element.id),
      kept.elements.map((element) => element.id),
    )
    assert.deepEqual(
      kept.parts.map(({ type, label }) => [type, label]),
      [['relation', 'API → Database: Reads']],
    )

    // Exported again: the same elements, by the new refs.
    const again = (await client.post('/exports').headers(json).loginAs(other).json({})).body()
    const keyOf = new Map(
      again.projects[0].model.elements.map((element: { ref: number; key: string }) => [
        element.ref,
        element.key,
      ]),
    )
    assert.sameMembers(
      again.projects[0].decisions[0].elementRefs.map((ref: number) => keyOf.get(ref)),
      ['db', 'erp'],
    )
  })

  test('come with no element while the model is off, and a ref not in the model refuses the file', async ({
    client,
    assert,
  }) => {
    const { bundle } = await exported(client, 'export-elements-off@example.com')

    const unknown = structuredClone(bundle)
    unknown.projects[0].decisions[0].elementRefs = [999_999]
    const refusing = await importer('import-elements-unknown@example.com')
    const refused = await upload(client, refusing, unknown)
    refused.assertStatus(422)
    assert.include(refused.body().error.message, 'names something not in the file')

    const off = await importer('import-elements-off@example.com', { model: false })
    ;(await upload(client, off, bundle)).assertStatus(201)
    const copy = await Project.query().where('userId', off.id).firstOrFail()
    const [kept] = await withLinks(Decision.query().where('projectId', copy.id))
    assert.lengthOf(kept.elements, 0)

    const exportedOff = (await client.post('/exports').headers(json).loginAs(off).json({})).body()
    assert.notProperty(exportedOff.projects[0].decisions[0], 'elementRefs')
  })
})
