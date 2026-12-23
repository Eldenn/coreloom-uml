import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { MODEL_LIMITS } from '@coreloom-uml/uml'
import { test } from '@japa/runner'
import Architecture from '#app/architectures/models/architecture'
import DiagramCodeLink from '#app/code-maps/models/diagram-code-link'
import DecisionPart from '#app/decisions/models/decision-part'
import { createDecision } from '#app/decisions/services/decision-writes'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import Project from '#app/projects/models/project'
import type User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import {
  addView,
  architecture,
  c4,
  elementOf,
  elementsOf,
  json,
  ON,
  owner,
  storedView,
} from '#tests/helpers/model-views'

type Client = Parameters<typeof owner>[0]

const SEQUENCE = {
  kind: 'sequence' as const,
  participants: [{ id: 'client', label: 'Client' }, { id: 'api' }],
  steps: [{ type: 'message' as const, from: 'client', to: 'api', arrow: 'sync', text: 'GET' }],
}

/** An architecture of the project that is not linked, as one that existed before the model. */
async function unlinked(client: Client, user: User, project: Project) {
  const created = await architecture(client, user, project.id)
  await Architecture.query().where('id', created.id).update({ modelLinkedAt: null })
  return created
}

function routes(client: Client, user: User, project: Project) {
  return {
    analysis: () =>
      client.get(`/projects/${project.id}/model/adoption`).headers(json).loginAs(user),
    item: (body: Record<string, unknown>) =>
      client
        .post(`/projects/${project.id}/model/adoption/items`)
        .headers(json)
        .loginAs(user)
        .json(body),
    link: (architectureId: number) =>
      client.post(`/architectures/${architectureId}/model-link`).headers(json).loginAs(user),
  }
}

/** Every row the adoption could write, for a before/after comparison. */
async function rowsOf(projectId: number) {
  const architectureIds = db.from('architectures').where('project_id', projectId).select('id')
  const diagramIds = db.from('diagrams').whereIn('architecture_id', architectureIds).select('id')
  return {
    elements: await db.from('model_elements').where('project_id', projectId).orderBy('id'),
    relations: await db.from('model_relations').where('project_id', projectId).orderBy('id'),
    index: await db
      .from('model_view_elements')
      .whereIn('diagram_id', diagramIds)
      .orderBy(['diagram_id', 'element_id']),
    architectures: await db
      .from('architectures')
      .where('project_id', projectId)
      .select('id', 'model_linked_at', 'updated_at')
      .orderBy('id'),
    diagrams: await db
      .from('diagrams')
      .whereIn('architecture_id', architectureIds)
      .select('id', 'version', 'content', 'updated_at')
      .orderBy('id'),
    codeLinks: await db.from('diagram_code_links').whereIn('diagram_id', diagramIds).orderBy('id'),
  }
}

const indexedKeys = async (diagramId: number) =>
  (
    await db
      .from('model_view_elements')
      .join('model_elements', 'model_elements.id', 'model_view_elements.element_id')
      .where('model_view_elements.diagram_id', diagramId)
      .orderBy('model_elements.key')
      .select('model_elements.key')
  ).map((row: { key: string }) => row.key)

/**
 * The framing's example: architecture A draws `api` as "API" (with `web` calling it), B draws
 * `api` as "Payments API", both from before the model.
 */
async function framing(client: Client, email: string) {
  const { user, project } = await owner(client, email)
  const a = await unlinked(client, user, project)
  const b = await unlinked(client, user, project)
  const viewA = (
    await addView(
      client,
      user,
      a.id,
      c4(
        [
          { id: 'api', label: 'API' },
          { id: 'web', label: 'Web' },
        ],
        [{ from: 'web', to: 'api', label: 'Calls' }],
      ),
    )
  ).diagram
  const viewB = (await addView(client, user, b.id, c4([{ id: 'api', label: 'Payments API' }])))
    .diagram
  return { user, project, a, b, viewA, viewB, ...routes(client, user, project) }
}

test.group('Model adoption', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('reports one id meaning two things across architectures, and writes nothing', async ({
    client,
    assert,
  }) => {
    const { project, a, b, viewA, viewB, analysis } = await framing(
      client,
      'adopt-read@example.com',
    )
    const before = await rowsOf(project.id)

    const response = await analysis()

    response.assertStatus(200)
    const body = response.body()
    const refA = {
      architectureId: a.id,
      architectureTitle: 'Shop',
      diagramId: viewA.id,
      title: 'View',
    }
    const refB = {
      architectureId: b.id,
      architectureTitle: 'Shop',
      diagramId: viewB.id,
      title: 'View',
    }
    assert.deepEqual(body.collisions, [
      {
        key: 'api',
        fields: ['label'],
        variants: [
          { kind: 'container', label: 'API', inModel: false, views: [refA] },
          { kind: 'container', label: 'Payments API', inModel: false, views: [refB] },
        ],
      },
    ])
    assert.deepEqual(
      body.elements.map((e: { key: string; inModel: boolean }) => [e.key, e.inModel]),
      [['web', false]],
    )
    // Two unlinked architectures drawing `api` two ways: both are blocked until the owner chooses.
    assert.deepEqual(body.architectures, [
      { id: a.id, title: 'Shop', viewCount: 1, collisions: ['api'] },
      { id: b.id, title: 'Shop', viewCount: 1, collisions: ['api'] },
    ])
    assert.deepEqual(body.differences, [])
    assert.deepEqual(await rowsOf(project.id), before)
  })

  test('renaming the id in one view, then linking both, gives two elements', async ({
    client,
    assert,
  }) => {
    const { project, a, b, viewB, analysis, item, link } = await framing(
      client,
      'adopt-framing@example.com',
    )
    await DiagramCodeLink.create({
      diagramId: viewB.id,
      elementId: 'api',
      codeKey: 'apps/payments/',
      status: 'confirmed',
    })
    const before = await rowsOf(project.id)

    // A links while B draws `api` another way: refused, nothing written.
    for (const architectureId of [a.id, b.id]) {
      const refused = await link(architectureId)
      refused.assertStatus(409)
      assert.equal(refused.body().error.code, 'collisions')
      assert.deepEqual(
        refused
          .body()
          .error.collisions[0].variants.map((v: { label: string; inModel: boolean }) => [
            v.label,
            v.inModel,
          ]),
        [
          ['API', false],
          ['Payments API', false],
        ],
      )
    }
    assert.deepEqual(await rowsOf(project.id), before)

    const renamed = await item({
      action: 'rename',
      key: 'api',
      diagramId: viewB.id,
      to: 'payments',
    })
    renamed.assertStatus(200)
    assert.deepEqual(renamed.body().view, { id: viewB.id, version: viewB.version + 1 })
    assert.deepEqual(
      renamed.body().adoption.architectures.map((x: { collisions: string[] }) => x.collisions),
      [[], []],
    )
    const stored = await storedView(viewB.id)
    assert.deepEqual(
      (stored.content as { elements: { id: string }[] }).elements.map((e) => e.id),
      ['payments'],
    )
    assert.deepEqual(
      (await DiagramCodeLink.query().where('diagramId', viewB.id)).map((l) => l.elementId),
      ['payments'],
    )

    const linkedA = await link(a.id)
    linkedA.assertStatus(200)
    assert.deepEqual(linkedA.body(), { architectureId: a.id, modelLinked: true, problems: [] })
    assert.lengthOf(await db.from('model_relations').where('project_id', project.id), 1)
    assert.isNotNull((await Architecture.findOrFail(a.id)).modelLinkedAt)
    const linkedB = await link(b.id)
    linkedB.assertStatus(200)
    assert.deepEqual(
      (await elementsOf(project.id)).map((e) => [e.key, e.label]),
      [
        ['api', 'API'],
        ['payments', 'Payments API'],
        ['web', 'Web'],
      ],
    )
    assert.deepEqual(await indexedKeys(viewB.id), ['payments'])
    const empty = (await analysis()).body()
    assert.deepEqual(empty.architectures, [])
    assert.deepEqual(empty.collisions, [])
  })

  test('an architecture linked first still blocks another that draws its id another way', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'adopt-model-collision@example.com')
    const { analysis, link } = routes(client, user, project)
    const linkedArchitecture = await architecture(client, user, project.id)
    await addView(client, user, linkedArchitecture.id, c4([{ id: 'api', label: 'API' }]))
    const older = await unlinked(client, user, project)
    await addView(client, user, older.id, c4([{ id: 'api', label: 'Payments API' }]))

    assert.deepEqual((await analysis()).body().architectures[0].collisions, ['api'])
    const refused = await link(older.id)
    refused.assertStatus(409)
    assert.deepEqual(
      refused.body().error.collisions[0].variants.map((v: { inModel: boolean }) => v.inModel),
      [true, false],
    )
    assert.isNull((await Architecture.findOrFail(older.id)).modelLinkedAt)
  })

  test('creates an element from the view the owner picks, then links the other reading', async ({
    client,
    assert,
  }) => {
    const { project, a, b, viewA, viewB, item, link } = await framing(
      client,
      'adopt-items@example.com',
    )

    const ambiguous = await item({ action: 'create', key: 'api' })
    ambiguous.assertStatus(422)
    assert.equal(ambiguous.body().error.code, 'choose_view')

    const created = await item({ action: 'create', key: 'api', diagramId: viewB.id })
    created.assertStatus(200)
    assert.include(created.body().element, { key: 'api', label: 'Payments API', kind: 'container' })
    assert.isNull(created.body().view)

    const aligned = await item({ action: 'link', key: 'api', diagramId: viewA.id })
    aligned.assertStatus(200)
    assert.deepEqual(aligned.body().view, { id: viewA.id, version: viewA.version + 1 })
    assert.equal(aligned.body().element.key, 'api')
    assert.deepEqual(aligned.body().adoption.collisions, [])
    // Linking a box already drawn the model's way writes nothing.
    const noop = await item({ action: 'link', key: 'api' })
    noop.assertStatus(200)
    assert.isNull(noop.body().view)

    ;(await link(a.id)).assertStatus(200)
    ;(await link(b.id)).assertStatus(200)
    assert.deepEqual(
      (await elementsOf(project.id)).map((e) => [e.key, e.label]),
      [
        ['api', 'Payments API'],
        ['web', 'Web'],
      ],
    )
    assert.deepEqual(await indexedKeys(viewA.id), ['api', 'web'])
    assert.deepEqual(await indexedKeys(viewB.id), ['api'])
  })

  test('creates a box after the frame it is drawn in, under it', async ({ client, assert }) => {
    const { user, project } = await owner(client, 'adopt-parent@example.com')
    const { item } = routes(client, user, project)
    const arch = await unlinked(client, user, project)
    await addView(
      client,
      user,
      arch.id,
      c4([{ id: 'api', label: 'API', boundary: 'shop' }], [], {
        boundaries: [{ id: 'shop', label: 'Shop', kind: 'system' }],
      }),
    )

    const early = await item({ action: 'create', key: 'api' })
    early.assertStatus(409)
    assert.equal(early.body().error.code, 'parent_first')

    ;(await item({ action: 'create', key: 'shop' })).assertStatus(200)
    const created = await item({ action: 'create', key: 'api' })
    created.assertStatus(200)
    assert.equal(created.body().element.parentId, (await elementOf(project.id, 'shop')).id)

    const again = await item({ action: 'create', key: 'api' })
    again.assertStatus(422)
    assert.equal(again.body().error.code, 'not_proposed')
  })

  test('links a sequence participant whose id is a key of the model', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'adopt-participant@example.com')
    const { analysis, link } = routes(client, user, project)
    const linkedArchitecture = await architecture(client, user, project.id)
    await addView(client, user, linkedArchitecture.id, c4([{ id: 'api', label: 'API' }]))
    const older = await unlinked(client, user, project)
    const sequence = (await addView(client, user, older.id, SEQUENCE as never)).diagram

    const body = (await analysis()).body()
    assert.deepEqual(body.participants, [
      {
        key: 'api',
        target: 'model',
        labels: [],
        views: [
          {
            architectureId: older.id,
            architectureTitle: 'Shop',
            diagramId: sequence.id,
            title: 'View',
          },
        ],
      },
    ])

    ;(await link(older.id)).assertStatus(200)
    assert.deepEqual(await indexedKeys(sequence.id), ['api'])
    // A participant creates nothing: `client` is no key of the model.
    assert.deepEqual(
      (await elementsOf(project.id)).map((e) => e.key),
      ['api'],
    )
  })

  test('reports ids that are not keys, links without them, and renames one into a key', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'adopt-invalid@example.com')
    const { analysis, item, link } = routes(client, user, project)
    const arch = await unlinked(client, user, project)
    const view = (
      await addView(
        client,
        user,
        arch.id,
        c4([
          { id: 'my-api', label: 'My API' },
          { id: 'db', label: 'Database' },
        ]),
      )
    ).diagram

    const body = (await analysis()).body()
    assert.deepEqual(body.invalidIds, [
      {
        id: 'my-api',
        views: [
          { architectureId: arch.id, architectureTitle: 'Shop', diagramId: view.id, title: 'View' },
        ],
      },
    ])

    const badName = await item({
      action: 'rename',
      key: 'my-api',
      diagramId: view.id,
      to: 'my api',
    })
    badName.assertStatus(422)
    assert.equal(badName.body().error.code, 'invalid_key')
    const taken = await item({ action: 'rename', key: 'my-api', diagramId: view.id, to: 'db' })
    taken.assertStatus(409)
    assert.equal(taken.body().error.code, 'key_in_use')
    const missing = await item({ action: 'rename', key: 'my-api', diagramId: view.id })
    missing.assertStatus(422)
    assert.equal(missing.body().error.code, 'missing_field')

    const renamed = await item({
      action: 'rename',
      key: 'my-api',
      diagramId: view.id,
      to: 'my_api',
    })
    renamed.assertStatus(200)
    assert.deepEqual(renamed.body().adoption.invalidIds, [])
    assert.deepEqual(
      renamed.body().adoption.elements.map((e: { key: string }) => e.key),
      ['db', 'my_api'],
    )

    ;(await link(arch.id)).assertStatus(200)
    assert.deepEqual(
      (await elementsOf(project.id)).map((e) => e.key),
      ['db', 'my_api'],
    )
  })

  test('an id that stays invalid links as a warning and stays out of the model', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'adopt-warning@example.com')
    const { link } = routes(client, user, project)
    const arch = await unlinked(client, user, project)
    await addView(client, user, arch.id, c4([{ id: 'my-api', label: 'My API' }]))

    const linked = await link(arch.id)

    linked.assertStatus(200)
    assert.deepEqual(
      linked.body().problems.map((p: { code: string; key: string }) => [p.code, p.key]),
      [['invalid_key', 'my-api']],
    )
    assert.lengthOf(await elementsOf(project.id), 0)
  })

  test('refuses a link of another kind, a view of a linked architecture and one outside', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'adopt-refusals@example.com')
    const { item, link } = routes(client, user, project)
    const linkedArchitecture = await architecture(client, user, project.id)
    const linkedView = (
      await addView(client, user, linkedArchitecture.id, c4([{ id: 'api', label: 'API' }]))
    ).diagram
    const arch = await unlinked(client, user, project)
    const view = (
      await addView(client, user, arch.id, c4([{ id: 'api', kind: 'system', label: 'API' }]))
    ).diagram

    const kind = await item({ action: 'link', key: 'api', diagramId: view.id })
    kind.assertStatus(422)
    assert.equal(kind.body().error.code, 'kind_mismatch')
    const conflict = await link(arch.id)
    conflict.assertStatus(409)
    assert.deepEqual(conflict.body().error.collisions[0].fields, ['kind'])

    const inLinked = await item({ action: 'rename', key: 'api', diagramId: linkedView.id, to: 'x' })
    inLinked.assertStatus(404)
    assert.deepEqual(inLinked.body(), {
      error: { message: 'View not found', code: 'view_not_found' },
    })

    const outside = await architecture(client, user, null)
    const refusedOutside = await link(outside.id)
    refusedOutside.assertStatus(422)
    assert.equal(refusedOutside.body().error.code, 'not_in_project')

    // Linking an architecture already linked writes nothing more.
    const again = await link(linkedArchitecture.id)
    again.assertStatus(200)
    assert.deepEqual(again.body().problems, [])
  })

  test('answers 404 for a view of another project, of the same account or another', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'adopt-other-project@example.com')
    const { item } = routes(client, user, project)
    const sibling = await Project.create({ userId: user.id, name: 'Other', description: null })
    const siblingArchitecture = await unlinked(client, user, sibling)
    const siblingView = (
      await addView(client, user, siblingArchitecture.id, c4([{ id: 'api', label: 'API' }]))
    ).diagram
    const { user: stranger, project: strangerProject } = await owner(
      client,
      'adopt-other-account@example.com',
    )
    const strangerArchitecture = await unlinked(client, stranger, strangerProject)
    const strangerView = (
      await addView(client, stranger, strangerArchitecture.id, c4([{ id: 'api', label: 'API' }]))
    ).diagram

    for (const view of [siblingView, strangerView]) {
      // Each view is of an unlinked architecture: only its project keeps it out.
      const create = await item({ action: 'create', key: 'api', diagramId: view.id })
      create.assertStatus(404)
      assert.deepEqual(create.body(), {
        error: { message: 'View not found', code: 'view_not_found' },
      })
      const link = await item({ action: 'link', key: 'api', diagramId: view.id })
      link.assertStatus(404)
      assert.deepEqual(link.body(), {
        error: { message: 'View not found', code: 'view_not_found' },
      })
      const rename = await item({ action: 'rename', key: 'api', diagramId: view.id, to: 'x' })
      rename.assertStatus(404)
      assert.deepEqual(rename.body(), {
        error: { message: 'View not found', code: 'view_not_found' },
      })
      assert.equal((await storedView(view.id)).version, view.version)
    }
    assert.lengthOf(await elementsOf(project.id), 0)
  })

  test('a link refused at its second view keeps nothing of the first', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'adopt-rollback@example.com')
    const { link } = routes(client, user, project)
    const arch = await unlinked(client, user, project)
    const first = (
      await addView(
        client,
        user,
        arch.id,
        c4(
          [
            { id: 'api', label: 'API' },
            { id: 'web', label: 'Web' },
          ],
          [{ from: 'web', to: 'api', label: 'Calls' }],
        ),
      )
    ).diagram
    // A view's label has no bound of its own; the model's refuses this one at the write.
    const tooLong = 'x'.repeat(MODEL_LIMITS.labelLength + 1)
    const second = (await addView(client, user, arch.id, c4([{ id: 'db', label: tooLong }])))
      .diagram
    assert.isBelow(first.id, second.id)
    const before = await rowsOf(project.id)

    const refused = await link(arch.id)

    refused.assertStatus(422)
    assert.deepEqual(
      refused.body().error.problems.map((p: { code: string; key?: string }) => [p.code, p.key]),
      [['invalid_value', 'db']],
    )
    // The first view's elements, relation and index were written, then rolled back.
    assert.deepEqual(await rowsOf(project.id), before)
    assert.lengthOf(await elementsOf(project.id), 0)
    assert.isNull((await Architecture.findOrFail(arch.id)).modelLinkedAt)
  })

  test('a rename in one view carries its decision parts and leaves other views alone', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'adopt-parts@example.com')
    const { item } = routes(client, user, project)
    const arch = await unlinked(client, user, project)
    const sequence = (await addView(client, user, arch.id, SEQUENCE as never)).diagram
    const other = (await addView(client, user, arch.id, c4([{ id: 'api', label: 'API' }]))).diagram
    const decision = await createDecision(project, {
      title: 'Gateway in front',
      options: [{ name: 'Gateway' }],
      parts: [{ diagramId: sequence.id, type: 'step', label: 'Client -> api: GET' }],
    })
    if (decision === 'full' || 'refused' in decision) throw new Error('decision not created')

    const renamed = await item({
      action: 'rename',
      key: 'api',
      diagramId: sequence.id,
      to: 'gateway',
    })

    renamed.assertStatus(200)
    assert.deepEqual(
      (await DecisionPart.query().where('diagramId', sequence.id)).map((part) => part.label),
      ['Client -> gateway: GET'],
    )
    const untouched = await storedView(other.id)
    assert.equal(untouched.version, other.version)
    assert.deepEqual(
      (untouched.content as { elements: { id: string }[] }).elements.map((e) => e.id),
      ['api'],
    )
  })

  test('a link in a view relabels the decision parts named after the old label', async ({
    client,
    assert,
  }) => {
    const { project, viewA, viewB, item } = await framing(client, 'adopt-link-parts@example.com')
    const decision = await createDecision(project, {
      title: 'One API',
      options: [{ name: 'Merge' }],
      parts: [
        { diagramId: viewA.id, type: 'element', label: 'API' },
        { diagramId: viewA.id, type: 'relation', label: 'Web → API: Calls' },
      ],
    })
    if (decision === 'full' || 'refused' in decision) throw new Error('decision not created')
    ;(await item({ action: 'create', key: 'api', diagramId: viewB.id })).assertStatus(200)

    const aligned = await item({ action: 'link', key: 'api', diagramId: viewA.id })

    aligned.assertStatus(200)
    assert.sameMembers(
      (await DecisionPart.query().where('diagramId', viewA.id)).map((part) => part.label),
      ['Payments API', 'Web → Payments API: Calls'],
    )
  })

  test('linking relabels the parts of a participant that now shows its element label', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'adopt-hydrated-parts@example.com')
    const { analysis, link } = routes(client, user, project)
    const linkedArchitecture = await architecture(client, user, project.id)
    await addView(client, user, linkedArchitecture.id, c4([{ id: 'api', label: 'API' }]))
    const older = await unlinked(client, user, project)
    const sequence = (
      await addView(client, user, older.id, {
        ...SEQUENCE,
        participants: [
          { id: 'client', label: 'Client' },
          { id: 'api', label: 'Backend' },
        ],
      } as never)
    ).diagram
    const decision = await createDecision(project, {
      title: 'Cache reads',
      options: [{ name: 'Cache' }],
      parts: [{ diagramId: sequence.id, type: 'step', label: 'Client -> Backend: GET' }],
    })
    if (decision === 'full' || 'refused' in decision) throw new Error('decision not created')

    const difference = (await analysis()).body().differences
    assert.deepEqual(
      difference.map((d: { key: string; field: string; values: { value: string }[] }) => [
        d.key,
        d.field,
        d.values.map((v) => v.value),
      ]),
      [['api', 'participantLabel', ['API', 'Backend']]],
    )

    ;(await link(older.id)).assertStatus(200)

    assert.deepEqual(
      (await DecisionPart.query().where('diagramId', sequence.id)).map((part) => part.label),
      ['Client -> API: GET'],
    )
    // The view's content itself is unchanged: only its hydrated reading shows the model's label.
    assert.equal((await storedView(sequence.id)).version, sequence.version)
  })

  test('links an architecture with an unreadable view, reported and left unindexed', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'adopt-unreadable@example.com')
    const { analysis, link } = routes(client, user, project)
    const arch = await unlinked(client, user, project)
    const good = (await addView(client, user, arch.id, c4([{ id: 'api', label: 'API' }]))).diagram
    const broken = (await addView(client, user, arch.id, c4([{ id: 'db', label: 'DB' }]))).diagram
    await db
      .from('diagrams')
      .where('id', broken.id)
      .update({ content: JSON.stringify({ kind: 'c4', elements: 'not a list' }) })

    assert.deepEqual(
      (await analysis()).body().unreadableViews.map((v: { diagramId: number }) => v.diagramId),
      [broken.id],
    )
    const linked = await link(arch.id)

    linked.assertStatus(200)
    assert.deepEqual(
      linked
        .body()
        .problems.map((p: { code: string; diagramId?: number }) => [p.code, p.diagramId]),
      [['unreadable_view', broken.id]],
    )
    assert.isNotNull((await Architecture.findOrFail(arch.id)).modelLinkedAt)
    assert.deepEqual(await indexedKeys(good.id), ['api'])
    assert.deepEqual(await indexedKeys(broken.id), [])
  })

  test('answers 404 with the flag off and to another account', async ({ client, assert }) => {
    const { user, project, a } = await framing(client, 'adopt-owner@example.com')
    const { user: stranger } = await owner(client, 'adopt-stranger@example.com')
    const other = routes(client, stranger, project)
    ;(await other.analysis()).assertStatus(404)
    ;(await other.item({ action: 'create', key: 'web' })).assertStatus(404)
    ;(await other.link(a.id)).assertStatus(404)

    const own = routes(client, user, project)
    ;(await own.analysis()).assertStatus(200)

    await updateFlag(FeatureFlagKey.ArchitectureModel, { ...ON, enabled: false }, user)
    ;(await own.analysis()).assertStatus(404)
    ;(await own.item({ action: 'create', key: 'web' })).assertStatus(404)
    ;(await own.link(a.id)).assertStatus(404)
    assert.lengthOf(await elementsOf(project.id), 0)
    assert.isNull((await Architecture.findOrFail(a.id)).modelLinkedAt)
  })
})
