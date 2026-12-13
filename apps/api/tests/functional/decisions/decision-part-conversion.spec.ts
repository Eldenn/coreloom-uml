import ace from '@adonisjs/core/services/ace'
import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import Architecture from '#app/architectures/models/architecture'
import DecisionPart from '#app/decisions/models/decision-part'
import { convertArchitectureParts } from '#app/decisions/services/part-conversion'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { createElement } from '#app/model/services/model-writes'
import type Project from '#app/projects/models/project'
import type User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { addView, architecture, c4, json, ON, owner } from '#tests/helpers/model-views'
import ModelConvertParts from '../../../commands/model-convert-parts.js'

type Client = Parameters<typeof owner>[0]

const VIEW = c4(
  [
    { id: 'api', label: 'API' },
    { id: 'db', label: 'Database' },
    { id: 'mailer', label: 'Worker' },
    { id: 'billing', label: 'Worker' },
  ],
  [{ from: 'api', to: 'db', label: 'Reads' }],
)

async function element(project: Project, key: string, label: string) {
  const created = await createElement(project, { key, kind: 'container', label })
  if (!created.ok) throw new Error(`${key} not created`)
  return created.value
}

/**
 * An architecture drawn before it was linked, its elements already in the model (as the adoption
 * leaves them), and a decision naming four parts of its view: a container, a relation, a line two
 * containers share, and a part of a second, unlinked architecture.
 */
async function setup(client: Client, email: string) {
  const { user, project } = await owner(client, email)
  await updateFlag(FeatureFlagKey.DesignRecords, ON, user)
  const drawn = await architecture(client, user, project.id)
  const other = await architecture(client, user, project.id)
  await Architecture.query().whereIn('id', [drawn.id, other.id]).update({ modelLinkedAt: null })
  const view = (await addView(client, user, drawn.id, VIEW)).diagram
  const otherView = (await addView(client, user, other.id, c4([{ id: 'api', label: 'API' }])))
    .diagram
  const ids = {
    api: (await element(project, 'api', 'API')).id,
    db: (await element(project, 'db', 'Database')).id,
  }
  await element(project, 'mailer', 'Worker')
  await element(project, 'billing', 'Worker')
  const decision = await decide(client, user, project.id, [
    { diagramId: view.id, type: 'element', label: 'API' },
    { diagramId: view.id, type: 'relation', label: 'API → Database: Reads' },
    { diagramId: view.id, type: 'element', label: 'Worker' },
    { diagramId: otherView.id, type: 'element', label: 'API' },
  ])
  return { user, project, drawn, view, otherView, ids, decision }
}

async function decide(client: Client, user: User, projectId: number, parts: unknown[]) {
  const created = await client
    .post(`/projects/${projectId}/decisions`)
    .headers(json)
    .loginAs(user)
    .json({ title: 'Where are orders kept?', options: [{ name: 'Postgres' }], parts })
  created.assertStatus(201)
  return created.body().decision as { id: number; elements: unknown[]; parts: unknown[] }
}

const link = (architectureId: number) =>
  Architecture.query().where('id', architectureId).update({ modelLinkedAt: DateTime.now() })

async function stored(decisionId: number) {
  const parts = await DecisionPart.query().where('decisionId', decisionId).orderBy('id', 'asc')
  const elements: { element_id: number }[] = await db
    .from('decision_elements')
    .where('decision_id', decisionId)
  return {
    parts: parts.map(({ type, label, diagramId }) => ({ diagramId, type, label })),
    elementIds: elements.map((row) => row.element_id),
  }
}

test.group('Decisions - parts converted when an architecture is linked', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('converts a part naming one linked container; keeps a relation and a shared line', async ({
    client,
    assert,
  }) => {
    const { drawn, view, otherView, ids, decision } = await setup(client, 'convert@example.com')
    // Named while the views were not linked: every part is kept as a part.
    assert.deepEqual(decision.elements, [])
    assert.lengthOf(decision.parts, 4)

    await link(drawn.id)
    const converted = await db.transaction(async (trx) =>
      convertArchitectureParts(await Architecture.findOrFail(drawn.id, { client: trx }), trx),
    )

    assert.equal(converted, 1)
    assert.deepEqual(await stored(decision.id), {
      elementIds: [ids.api],
      parts: [
        { diagramId: view.id, type: 'relation', label: 'API → Database: Reads' },
        { diagramId: view.id, type: 'element', label: 'Worker' },
        { diagramId: otherView.id, type: 'element', label: 'API' },
      ],
    })
    // A second run finds nothing more to convert.
    const again = await db.transaction(async (trx) =>
      convertArchitectureParts(await Architecture.findOrFail(drawn.id, { client: trx }), trx),
    )
    assert.equal(again, 0)
  })

  test('linking the architecture through its route converts its parts', async ({
    client,
    assert,
  }) => {
    const { user, drawn, view, otherView, ids, decision } = await setup(
      client,
      'convert-link@example.com',
    )

    const linked = await client
      .post(`/architectures/${drawn.id}/model-link`)
      .headers(json)
      .loginAs(user)

    linked.assertStatus(200)
    assert.deepEqual(await stored(decision.id), {
      elementIds: [ids.api],
      parts: [
        { diagramId: view.id, type: 'relation', label: 'API → Database: Reads' },
        { diagramId: view.id, type: 'element', label: 'Worker' },
        { diagramId: otherView.id, type: 'element', label: 'API' },
      ],
    })
  })

  test('model:convert-parts converts the parts of the linked architectures only', async ({
    client,
    assert,
  }) => {
    const { project, drawn, otherView, ids, decision } = await setup(
      client,
      'convert-command@example.com',
    )
    await link(drawn.id)

    ace.ui.switchMode('raw')
    const command = await ace.create(ModelConvertParts, [`--project=${project.id}`])
    await command.exec()
    ace.ui.switchMode('normal')

    command.assertSucceeded()
    const after = await stored(decision.id)
    assert.deepEqual(after.elementIds, [ids.api])
    assert.deepInclude(after.parts, { diagramId: otherView.id, type: 'element', label: 'API' })
    assert.lengthOf(after.parts, 3)
  })

  test('converts nothing while the flag is off for the owner', async ({ client, assert }) => {
    const { user, project, drawn, decision } = await setup(client, 'convert-off@example.com')
    await link(drawn.id)
    await updateFlag(FeatureFlagKey.ArchitectureModel, { ...ON, enabled: false }, user)

    ace.ui.switchMode('raw')
    const command = await ace.create(ModelConvertParts, [`--project=${project.id}`])
    await command.exec()
    ace.ui.switchMode('normal')

    command.assertSucceeded()
    const after = await stored(decision.id)
    assert.deepEqual(after.elementIds, [])
    assert.lengthOf(after.parts, 4)
  })
})
