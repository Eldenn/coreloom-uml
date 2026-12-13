import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import Architecture from '#app/architectures/models/architecture'
import { updateArchitecture } from '#app/architectures/services/architecture-writes'
import { AssistantRole, ChangeStatus } from '#app/assistant/constants/assistant'
import AssistantConversation from '#app/assistant/models/assistant-conversation'
import AssistantMessage from '#app/assistant/models/assistant-message'
import { createDecision } from '#app/decisions/services/decision-writes'
import { DesignFindingKind, projectDesignFindings } from '#app/decisions/services/design-review'
import Diagram from '#app/diagrams/models/diagram'
import ModelRelation from '#app/model/models/model-relation'
import { projectModelRevision } from '#app/model/services/model-rows'
import { createElement } from '#app/model/services/model-writes'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import {
  addView,
  architecture,
  c4,
  elementOf,
  elementsOf,
  json,
  labelIn,
  owner,
  readers,
  renameInModel,
  saveView,
  storedView,
} from '#tests/helpers/model-views'

const API = { id: 'api', label: 'API', technology: 'AdonisJS' }

test.group('Linked views - flag off or outside a project', (group) => {
  group.each.setup(() => withDefaultFlags())

  for (const [what, flagged, inProject, linkedAtCreation] of [
    ['flag off', false, true, false],
    ['flag on, outside any project', true, false, false],
    ['flag on, in a project, model_linked_at null', true, true, true],
  ] as const) {
    test(`${what}: reads and saves behave as without the model`, async ({ client, assert }) => {
      const { user, project, secret } = await owner(
        client,
        `views-off-${flagged}-${inProject}@example.com`,
        { model: flagged },
      )
      const created = await architecture(client, user, inProject ? project.id : null)
      assert.equal(created.modelLinked, linkedAtCreation)
      if (linkedAtCreation) {
        // As an architecture moved into the project: in it, flag on, not linked.
        await Architecture.query().where('id', created.id).update({ modelLinkedAt: null })
      } else {
        // Even marked linked by hand, nothing applies without the flag and a project.
        await Architecture.query().where('id', created.id).update({ modelLinkedAt: DateTime.now() })
      }
      await createElement(project, { key: 'api', kind: 'container', label: 'Model name' })

      const { diagram, modelProblems } = await addView(client, user, created.id, c4([API]))
      assert.deepEqual(modelProblems, [])
      assert.isNull(diagram.modelRevision)
      const saved = await saveView(client, user, created.id, diagram.id, {
        content: c4([
          { ...API, label: 'Backend' },
          { id: 'web', label: 'Web' },
        ]),
        version: diagram.version,
      })
      saved.assertStatus(200)

      const stored = await storedView(diagram.id)
      assert.deepEqual(saved.body().diagram.content, stored.content)
      assert.isNull(saved.body().diagram.modelRevision)
      const read = await readers(client, user, secret, created.id, diagram.id)
      for (const served of [read.editor.content, read.shared, read.source, read.mcp])
        assert.deepEqual(served, stored.content)
      assert.isNull(read.editor.modelRevision)
      assert.isNull(read.sourceRevision)
      // `modelLinked` reads the column only: with the flag off it may say true, nothing applies.
      if (flagged) assert.isFalse(read.modelLinked)
      assert.deepEqual(saved.body().modelProblems, [])
      // The model is as it was: only the element made by hand.
      assert.deepEqual(
        (await elementsOf(project.id)).map((element) => [element.key, element.label]),
        [['api', 'Model name']],
      )
      assert.lengthOf(await ModelRelation.query().where('projectId', project.id), 0)
    })
  }

  test('an architecture created in a project with the flag on is linked', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'views-linked-on-create@example.com')
    const created = await architecture(client, user, project.id)
    assert.isTrue(created.modelLinked)
    const outside = await architecture(client, user, null)
    assert.isFalse(outside.modelLinked)
  })
})

test.group('Linked views - read through the model', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('a label renamed in one view is read in another without touching it', async ({
    client,
    assert,
  }) => {
    const { user, project, secret } = await owner(client, 'views-rename@example.com')
    const a = await architecture(client, user, project.id)
    const b = await architecture(client, user, project.id)
    const viewA = (await addView(client, user, a.id, c4([API]))).diagram
    const viewB = (await addView(client, user, b.id, c4([API, { id: 'db', label: 'DB' }]))).diagram
    const storedB = await storedView(viewB.id)

    const saved = await saveView(client, user, a.id, viewA.id, {
      content: c4([{ ...API, label: 'Backend' }]),
      version: viewA.version,
    })
    saved.assertStatus(200)
    assert.equal(labelIn(saved.body().diagram.content, 'api'), 'Backend')

    const api = await elementOf(project.id, 'api')
    assert.equal(api.label, 'Backend')
    const afterB = await storedView(viewB.id)
    assert.equal(afterB.version, storedB.version)
    assert.deepEqual(afterB.content, storedB.content)
    assert.equal(labelIn(afterB.content, 'api'), 'API')

    const read = await readers(client, user, secret, b.id, viewB.id)
    assert.isTrue(read.modelLinked)
    for (const served of [read.editor.content, read.shared, read.source, read.mcp])
      assert.equal(labelIn(served, 'api'), 'Backend')
    const revision = await projectModelRevision(project.id)
    assert.equal(read.editor.modelRevision, revision)
    assert.equal(read.sourceRevision, revision)
    assert.equal(read.editor.version, storedB.version)
  })

  test('a new box joins, a relation joins then attaches, removing a box deletes nothing', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'views-join@example.com')
    const a = await architecture(client, user, project.id)
    const first = await addView(client, user, a.id, c4([API]))
    const withWeb = await saveView(client, user, a.id, first.diagram.id, {
      content: c4([API, { id: 'web', label: 'Web' }], [{ from: 'web', to: 'api', label: 'calls' }]),
      version: 1,
    })
    withWeb.assertStatus(200)
    assert.deepEqual(
      (await elementsOf(project.id)).map((element) => element.key),
      ['api', 'web'],
    )
    const [relation] = await ModelRelation.query().where('projectId', project.id)
    assert.equal(relation.label, 'calls')
    assert.isNull(relation.technology)

    const attached = await saveView(client, user, a.id, first.diagram.id, {
      content: c4(
        [API, { id: 'web', label: 'Web' }],
        [{ from: 'web', to: 'api', label: 'calls', technology: 'HTTPS' }],
      ),
      version: 2,
    })
    attached.assertStatus(200)
    const relations = await ModelRelation.query().where('projectId', project.id)
    assert.lengthOf(relations, 1)
    assert.equal(relations[0].technology, 'HTTPS')

    const removed = await saveView(client, user, a.id, first.diagram.id, {
      content: c4([API]),
      version: 3,
    })
    removed.assertStatus(200)
    assert.deepEqual(
      (await elementsOf(project.id)).map((element) => element.key),
      ['api', 'web'],
    )
    assert.lengthOf(await ModelRelation.query().where('projectId', project.id), 1)
  })

  test('a sequence participant joins only when its id is already a key', async ({
    client,
    assert,
  }) => {
    const { user, project, secret } = await owner(client, 'views-sequence@example.com')
    const a = await architecture(client, user, project.id)
    await addView(client, user, a.id, c4([API]))
    const sequence = {
      kind: 'sequence' as const,
      participants: [{ id: 'client', label: 'Client' }, { id: 'api' }],
      steps: [{ type: 'message' as const, from: 'client', to: 'api', arrow: 'sync', text: 'GET' }],
    }
    const added = await addView(client, user, a.id, sequence as never)
    assert.deepEqual(
      (await elementsOf(project.id)).map((element) => element.key),
      ['api'],
    )
    // Read through the model: the participant without a label shows the element's.
    const read = await readers(client, user, secret, a.id, added.diagram.id)
    assert.equal(labelIn(read.editor.content, 'api'), 'API')
    assert.equal(labelIn(read.mcp, 'api'), 'API')

    const renamed = await saveView(client, user, a.id, added.diagram.id, {
      content: {
        ...sequence,
        participants: [
          { id: 'client', label: 'Client' },
          { id: 'api', label: 'Gateway' },
        ],
      } as never,
      version: added.diagram.version,
    })
    renamed.assertStatus(200)
    assert.equal((await elementOf(project.id, 'api')).label, 'Gateway')
    assert.deepEqual(
      (await elementsOf(project.id)).map((element) => element.key),
      ['api'],
    )
  })

  test('a view newly drawing an element keeps the model attributes, with a warning', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'views-differs@example.com')
    const a = await architecture(client, user, project.id)
    await addView(client, user, a.id, c4([API]))
    const second = await addView(client, user, a.id, c4([{ ...API, label: 'Other name' }]))
    assert.deepEqual(
      second.modelProblems.map((problem) => problem.code),
      ['differs_from_model'],
    )
    assert.equal(labelIn(second.diagram.content, 'api'), 'API')
    assert.equal((await elementOf(project.id, 'api')).label, 'API')
  })
})

test.group('Linked views - stale tabs and the model revision', (group) => {
  group.each.setup(() => withDefaultFlags())

  async function twoViews(client: Parameters<typeof owner>[0], email: string) {
    const { user, project } = await owner(client, email)
    const a = await architecture(client, user, project.id)
    const b = await architecture(client, user, project.id)
    const viewA = (await addView(client, user, a.id, c4([API]))).diagram
    const viewB = (await addView(client, user, b.id, c4([API]))).diagram
    const rename = async (label: string, version: number) => {
      const saved = await saveView(client, user, a.id, viewA.id, {
        content: c4([{ ...API, label }]),
        version,
      })
      saved.assertStatus(200)
    }
    return { user, project, a, b, viewA, viewB, rename }
  }

  test('a view saved with the label it had before a rename elsewhere keeps the newer name', async ({
    client,
    assert,
  }) => {
    const { user, project, b, viewB, rename } = await twoViews(client, 'views-stale@example.com')
    // The tab on B loaded "API", then A renamed it.
    await rename('Backend', 1)
    const saved = await saveView(client, user, b.id, viewB.id, {
      content: c4([API, { id: 'db', label: 'DB' }]),
      version: viewB.version,
    })
    saved.assertStatus(200)
    assert.equal((await elementOf(project.id, 'api')).label, 'Backend')
    // Stored as sent, served through the model.
    assert.equal(labelIn((await storedView(viewB.id)).content, 'api'), 'API')
    assert.equal(labelIn(saved.body().diagram.content, 'api'), 'Backend')
  })

  test('with modelRevision, a tab two model changes behind does not revert the second', async ({
    client,
    assert,
  }) => {
    const { user, project, b, viewB, rename } = await twoViews(
      client,
      'views-three-steps@example.com',
    )
    await rename('Backend', 1)
    // The tab on B loads now: "Backend", at this revision.
    const loaded = await client.get(`/architectures/${b.id}`).headers(json).loginAs(user)
    const served = loaded
      .body()
      .architecture.diagrams.find((d: { id: number }) => d.id === viewB.id)
    assert.equal(labelIn(served.content, 'api'), 'Backend')
    assert.equal(served.modelRevision, await projectModelRevision(project.id))
    await rename('Gateway', 2)

    const saved = await saveView(client, user, b.id, viewB.id, {
      content: served.content,
      version: served.version,
      modelRevision: served.modelRevision,
    })
    saved.assertStatus(200)
    assert.equal((await elementOf(project.id, 'api')).label, 'Gateway')
    assert.equal(labelIn(saved.body().diagram.content, 'api'), 'Gateway')
  })

  test('without modelRevision, that tab writes back what it was served (known limit)', async ({
    client,
    assert,
  }) => {
    const { user, project, b, viewB, rename } = await twoViews(
      client,
      'views-three-steps-old@example.com',
    )
    await rename('Backend', 1)
    const loaded = await client.get(`/architectures/${b.id}`).headers(json).loginAs(user)
    const served = loaded
      .body()
      .architecture.diagrams.find((d: { id: number }) => d.id === viewB.id)
    await rename('Gateway', 2)

    // Today's editor sends no revision: the base is the stored copy ("API"), so "Backend" reads
    // as this view's change. The editor sends `modelRevision` from PR 4 on.
    const saved = await saveView(client, user, b.id, viewB.id, {
      content: served.content,
      version: served.version,
    })
    saved.assertStatus(200)
    assert.equal((await elementOf(project.id, 'api')).label, 'Backend')
  })

  test('with modelRevision, an edit back to the stored label is still an edit', async ({
    client,
    assert,
  }) => {
    const { user, project, b, viewB, rename } = await twoViews(
      client,
      'views-revision-edit@example.com',
    )
    await rename('Backend', 1)
    const revision = await projectModelRevision(project.id)
    // B's stored copy still says "API"; its tab showed "Backend" and the owner types "API".
    const saved = await saveView(client, user, b.id, viewB.id, {
      content: c4([API]),
      version: viewB.version,
      modelRevision: revision,
    })
    saved.assertStatus(200)
    assert.equal((await elementOf(project.id, 'api')).label, 'API')
  })
})

test.group('Linked views - refused and warned saves', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('a save that would break the model answers 422 and writes nothing', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'views-invalid@example.com')
    const a = await architecture(client, user, project.id)
    const { diagram } = await addView(client, user, a.id, c4([API]))
    const before = await storedView(diagram.id)

    const saved = await saveView(client, user, a.id, diagram.id, {
      content: c4([API, { id: 'web', label: 'W'.repeat(201) }]),
      version: diagram.version,
    })

    saved.assertStatus(422)
    assert.equal(saved.body().error.code, 'invalid_model')
    assert.include(
      saved.body().error.problems.map((problem: { code: string }) => problem.code),
      'invalid_value',
    )
    const after = await storedView(diagram.id)
    assert.equal(after.version, before.version)
    assert.deepEqual(after.content, before.content)
    assert.deepEqual(
      (await elementsOf(project.id)).map((element) => element.key),
      ['api'],
    )
  })

  test('a box drawn as another kind stays out of the model, with a warning', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'views-kind-mismatch@example.com')
    const a = await architecture(client, user, project.id)
    const { diagram } = await addView(client, user, a.id, c4([API]))
    const asSystem = c4([{ ...API, kind: 'system', label: 'Renamed' }])

    const saved = await client
      .put(`/architectures/${a.id}/diagrams/${diagram.id}/source`)
      .headers(json)
      .loginAs(user)
      .json({ source: JSON.stringify(asSystem), format: 'json', version: diagram.version })

    saved.assertStatus(200)
    assert.include(
      saved.body().modelProblems.map((problem: { code: string }) => problem.code),
      'kind_mismatch',
    )
    const api = await elementOf(project.id, 'api')
    assert.equal(api.kind, 'container')
    assert.equal(api.label, 'API')
    // Not linked: served as drawn.
    assert.equal(labelIn(saved.body().diagram.content, 'api'), 'Renamed')
  })

  test('the text save writes the model in its transaction', async ({ client, assert }) => {
    const { user, project } = await owner(client, 'views-source-save@example.com')
    const a = await architecture(client, user, project.id)
    const { diagram } = await addView(client, user, a.id, c4([API]))

    const saved = await client
      .put(`/architectures/${a.id}/diagrams/${diagram.id}/source`)
      .headers(json)
      .loginAs(user)
      .json({
        source: JSON.stringify(c4([{ ...API, technology: 'Go' }])),
        format: 'json',
        version: diagram.version,
      })

    saved.assertStatus(200)
    assert.deepEqual(saved.body().modelProblems, [])
    assert.equal((await elementOf(project.id, 'api')).technology, 'Go')
    assert.equal(saved.body().diagram.modelRevision, await projectModelRevision(project.id))
  })

  test('a conflict answers the view as the model reads it', async ({ client, assert }) => {
    const { user, project } = await owner(client, 'views-conflict@example.com')
    const a = await architecture(client, user, project.id)
    const { diagram } = await addView(client, user, a.id, c4([API]))
    await renameInModel(project, 'api', 'Backend')

    const saved = await saveView(client, user, a.id, diagram.id, {
      content: c4([API]),
      version: diagram.version + 5,
    })

    saved.assertStatus(409)
    assert.equal(labelIn(saved.body().diagram.content, 'api'), 'Backend')
  })
})

test.group('Linked views - assistant, move, duplicate, design review', (group) => {
  group.each.setup(() => withDefaultFlags())

  /** A linked view drawing `api`, and an accepted-to-be assistant change renaming it Backend. */
  async function assistantRename(client: Parameters<typeof owner>[0], email: string) {
    const { user, project } = await owner(client, email)
    const a = await architecture(client, user, project.id)
    const { diagram } = await addView(client, user, a.id, c4([API]))
    const stored = await storedView(diagram.id)
    const conversation = await AssistantConversation.create({ userId: user.id, title: '' })
    const message = await AssistantMessage.create({
      conversationId: conversation.id,
      architectureId: a.id,
      role: AssistantRole.Assistant,
      content: 'Done.',
      changes: [
        {
          op: 'update',
          diagramId: diagram.id,
          kind: 'c4',
          title: 'View',
          format: stored.format,
          before: stored.content,
          after: c4([{ ...API, label: 'Backend' }]),
          baseVersion: stored.version,
          baseTitle: stored.title,
          baseFormat: stored.format,
          relayout: false,
          placed: 0,
          status: ChangeStatus.Pending,
          appliedVersion: null,
          problems: [],
        },
      ],
    })
    const prefix = `/architectures/${a.id}/assistant/conversations/${conversation.id}/messages/${message.id}/changes`
    const act = (action: 'accept' | 'undo') =>
      client.post(`${prefix}/0/${action}`).headers(json).loginAs(user)
    return { user, project, message, act }
  }

  test("the assistant's accepted change writes the model, its undo writes it back", async ({
    client,
    assert,
  }) => {
    const { project, message, act } = await assistantRename(client, 'views-assistant@example.com')

    const accepted = await act('accept')
    accepted.assertStatus(200)
    assert.equal((await elementOf(project.id, 'api')).label, 'Backend')
    const revision = await projectModelRevision(project.id)
    assert.equal(accepted.body().diagram.modelRevision, revision)
    await message.refresh()
    assert.equal(message.changes?.[0].acceptedModelRevision, revision)

    const undone = await act('undo')
    undone.assertStatus(200)
    assert.equal((await elementOf(project.id, 'api')).label, 'API')
  })

  test('an undo after another view renamed the element keeps the newer name', async ({
    client,
    assert,
  }) => {
    const { user, project, act } = await assistantRename(client, 'views-assistant-undo@example.com')
    ;(await act('accept')).assertStatus(200)
    // Another architecture's view renames `api` after the accept.
    const b = await architecture(client, user, project.id)
    const viewB = (await addView(client, user, b.id, c4([{ ...API, label: 'Backend' }]))).diagram
    const renamed = await saveView(client, user, b.id, viewB.id, {
      content: c4([{ ...API, label: 'Gateway' }]),
      version: viewB.version,
    })
    renamed.assertStatus(200)

    const undone = await act('undo')

    undone.assertStatus(200)
    assert.equal((await elementOf(project.id, 'api')).label, 'Gateway')
    // The view itself is back to what it was before the change.
    assert.equal(labelIn((await storedView(undone.body().diagram.id)).content, 'api'), 'API')
  })

  test('moving a linked architecture out unlinks it, its views keeping what they showed', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'views-move@example.com')
    const a = await architecture(client, user, project.id)
    const { diagram } = await addView(client, user, a.id, c4([API]))
    await renameInModel(project, 'api', 'Backend')

    const moved = await client
      .patch(`/architectures/${a.id}`)
      .headers(json)
      .loginAs(user)
      .json({ projectId: null })

    moved.assertStatus(200)
    assert.isFalse(moved.body().architecture.modelLinked)
    const served = moved
      .body()
      .architecture.diagrams.find((d: { id: number }) => d.id === diagram.id)
    assert.equal(labelIn(served.content, 'api'), 'Backend')
    assert.equal(served.version, diagram.version + 1)
    assert.isNull(served.modelRevision)
    const stored = await storedView(diagram.id)
    assert.equal(labelIn(stored.content, 'api'), 'Backend')
    assert.isNull((await Architecture.findOrFail(a.id)).modelLinkedAt)

    // Moving it back in leaves it unlinked.
    const back = await client
      .patch(`/architectures/${a.id}`)
      .headers(json)
      .loginAs(user)
      .json({ projectId: project.id })
    back.assertStatus(200)
    assert.isFalse(back.body().architecture.modelLinked)
  })

  test('a copy of a linked architecture is linked', async ({ client, assert }) => {
    const { user, project } = await owner(client, 'views-duplicate@example.com')
    const a = await architecture(client, user, project.id)
    await addView(client, user, a.id, c4([API]))
    await renameInModel(project, 'api', 'Backend')

    const copy = await client.post(`/architectures/${a.id}/duplicate`).headers(json).loginAs(user)

    copy.assertStatus(201)
    assert.isTrue(copy.body().architecture.modelLinked)
    const view = copy
      .body()
      .architecture.diagrams.find((d: { content: unknown }) => d.content !== null)
    assert.equal(labelIn(view.content, 'api'), 'Backend')
  })

  test('the design review reads decision parts against the views as the model names them', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'views-design-review@example.com')
    const a = await architecture(client, user, project.id)
    const { diagram } = await addView(client, user, a.id, c4([API]))
    await renameInModel(project, 'api', 'Backend')
    for (const label of ['Backend', 'API']) {
      const created = await createDecision(project, {
        title: `Named ${label}`,
        options: [{ name: 'Keep' }],
        parts: [{ diagramId: diagram.id, type: 'element', label }],
      })
      assert.notProperty(created, 'refused')
    }

    const stale = (await projectDesignFindings(project.id)).filter(
      (finding) => finding.kind === DesignFindingKind.StalePart,
    )
    assert.deepEqual(
      stale.map((finding) => finding.subject),
      ['Named API'],
    )
    assert.lengthOf(await Diagram.query().where('id', diagram.id), 1)
  })
})

test.group('Linked views - revisions, forced saves, unlinking', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('a linked view of an empty model reads at revision 0, an unlinked one at null', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'views-revision-zero@example.com')
    const linked = await architecture(client, user, project.id)
    const outside = await architecture(client, user, null)

    const read = async (id: number) =>
      (await client.get(`/architectures/${id}`).headers(json).loginAs(user)).body().architecture
        .diagrams[0].modelRevision

    assert.strictEqual(await read(linked.id), 0)
    assert.isNull(await read(outside.id))
  })

  test('a forced save over a key change warns that it recreates the old key', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'views-forced-recreate@example.com')
    const a = await architecture(client, user, project.id)
    const { diagram } = await addView(client, user, a.id, c4([API]))
    const api = await elementOf(project.id, 'api')
    // The tab loaded the view at this version, then the key changed.
    ;(
      await client
        .put(`/projects/${project.id}/model/elements/${api.id}/key`)
        .headers(json)
        .loginAs(user)
        .json({ key: 'gateway' })
    ).assertStatus(200)

    const saved = await saveView(client, user, a.id, diagram.id, {
      content: c4([{ ...API, label: 'Still API' }]),
      version: diagram.version,
      force: true,
    })

    saved.assertStatus(200)
    const warning = saved
      .body()
      .modelProblems.find(
        (problem: { code: string }) => problem.code === 'recreated_after_key_change',
      )
    assert.deepEqual(warning?.keys, ['api'])
    assert.equal(warning?.severity, 'warning')
    assert.deepEqual(
      (await elementsOf(project.id)).map((element) => element.key),
      ['api', 'gateway'],
    )
  })

  test('a forced save that only adds a box does not warn', async ({ client, assert }) => {
    const { user, project } = await owner(client, 'views-forced-plain@example.com')
    const a = await architecture(client, user, project.id)
    const { diagram } = await addView(client, user, a.id, c4([API]))
    ;(
      await saveView(client, user, a.id, diagram.id, {
        content: c4([{ ...API, description: 'Serves the shop' }]),
        version: diagram.version,
      })
    ).assertStatus(200)

    const saved = await saveView(client, user, a.id, diagram.id, {
      content: c4([API, { id: 'cache', label: 'Cache' }]),
      version: diagram.version,
      force: true,
    })

    saved.assertStatus(200)
    assert.deepEqual(saved.body().modelProblems, [])
    assert.include(
      (await elementsOf(project.id)).map((element) => element.key),
      'cache',
    )
  })

  test('a move reads model_linked_at again under the lock', async ({ client, assert }) => {
    const { user, project } = await owner(client, 'views-move-relock@example.com')
    const a = await architecture(client, user, project.id)
    const { diagram } = await addView(client, user, a.id, c4([API]))
    await renameInModel(project, 'api', 'Backend')
    // Loaded while unlinked, linked meanwhile (as the adoption will), then moved out.
    await Architecture.query().where('id', a.id).update({ modelLinkedAt: null })
    const loaded = await Architecture.findOrFail(a.id)
    await Architecture.query().where('id', a.id).update({ modelLinkedAt: DateTime.now() })

    assert.isTrue(await updateArchitecture(loaded, user, { projectId: null }))

    const stored = await storedView(diagram.id)
    assert.equal(labelIn(stored.content, 'api'), 'Backend')
    assert.equal(stored.version, diagram.version + 1)
    const after = await Architecture.findOrFail(a.id)
    assert.isNull(after.modelLinkedAt)
    assert.isNull(after.projectId)
  })
})
