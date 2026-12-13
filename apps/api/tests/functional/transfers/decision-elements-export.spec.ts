import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import Architecture from '#app/architectures/models/architecture'
import Decision from '#app/decisions/models/decision'
import { withLinks } from '#app/decisions/services/decision-writes'
import Diagram from '#app/diagrams/models/diagram'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { createElement } from '#app/model/services/model-writes'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { addView, architecture, c4, elementOf, json, ON, owner } from '#tests/helpers/model-views'

type Part = { diagramRef: number; type: string; label: string }

test.group('Export - the model elements a decision names', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('are written as element parts of a view drawing them, and come back as parts', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'export-elements@example.com')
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
    assert.lengthOf(created.body().decision.elements, 2)

    const exported = await client.post('/exports').headers(json).loginAs(user).json({})

    exported.assertStatus(200)
    const [decision] = exported.body().projects[0].decisions
    assert.sameDeepMembers(decision.parts as Part[], [
      { diagramRef: view.id, type: 'relation', label: 'API → Database: Reads' },
      // The element no view draws has no line to be named by: it is left out.
      { diagramRef: view.id, type: 'element', label: 'Database' },
    ])

    const other = await User.create({
      email: 'import-elements@example.com',
      password: 'a-very-strong-passphrase',
    })
    await updateFlag(FeatureFlagKey.DesignRecords, ON, other)
    const imported = await client
      .post('/imports')
      .headers(json)
      .loginAs(other)
      .file('file', Buffer.from(JSON.stringify(exported.body())), { filename: 'export.json' })
    imported.assertStatus(201)
    const copy = await Project.query().where('userId', other.id).firstOrFail()
    const copied = await Architecture.query().where('projectId', copy.id).firstOrFail()
    const copiedView = await Diagram.query()
      .where('architectureId', copied.id)
      .where('title', 'View')
      .firstOrFail()
    const [kept] = await withLinks(Decision.query().where('projectId', copy.id))
    assert.sameDeepMembers(
      kept.parts.map(({ diagramId, type, label }) => ({ diagramId, type, label })),
      [
        { diagramId: copiedView.id, type: 'relation', label: 'API → Database: Reads' },
        { diagramId: copiedView.id, type: 'element', label: 'Database' },
      ],
    )
  })
})
