import db from '@adonisjs/lucid/services/db'
import { test } from '@japa/runner'
import Architecture from '#app/architectures/models/architecture'
import { AssistantRole, ChangeStatus } from '#app/assistant/constants/assistant'
import AssistantConversation from '#app/assistant/models/assistant-conversation'
import AssistantMessage from '#app/assistant/models/assistant-message'
import DiagramCodeLink from '#app/code-maps/models/diagram-code-link'
import CodeReview from '#app/code-reviews/models/code-review'
import CodeReviewFinding from '#app/code-reviews/models/code-review-finding'
import DecisionPart from '#app/decisions/models/decision-part'
import { createDecision } from '#app/decisions/services/decision-writes'
import { DesignFindingKind, projectDesignFindings } from '#app/decisions/services/design-review'
import ModelElement from '#app/model/models/model-element'
import type Project from '#app/projects/models/project'
import type User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import {
  addView,
  architecture,
  c4,
  elementOf,
  json,
  owner,
  storedView,
} from '#tests/helpers/model-views'

type Client = Parameters<typeof owner>[0]

const SEQUENCE = {
  kind: 'sequence' as const,
  participants: [{ id: 'client', label: 'Client' }, { id: 'api' }],
  steps: [{ type: 'message' as const, from: 'client', to: 'api', arrow: 'sync', text: 'GET' }],
}

/** One finding of a review of `diagramId` about `elementId`. */
async function finding(user: User, project: Project, diagramId: number, elementId: string) {
  const review = await CodeReview.create({
    projectId: project.id,
    userId: user.id,
    codeMapId: null,
    repositoryUrl: 'https://github.com/acme/shop',
    branch: 'main',
    commitSha: 'abc1234',
    providerKind: 'openai-compatible',
    model: 'test-model',
    includeSnippets: false,
    locale: 'en',
    diagrams: [],
  } as never)
  return CodeReviewFinding.create({
    codeReviewId: review.id,
    diagramId,
    elementId,
    status: 'deviates',
    severity: 'high',
    comment: 'Reaches into the database.',
    evidence: [],
    resolution: 'open',
  })
}

/**
 * Two linked architectures: A draws `api` and `web` in a C4 view (with a layout), B names `api`
 * as an unlabelled participant of a sequence. C, in the same project but unlinked, draws its own
 * `api`. Code links, a finding and decision parts name `api` on A and B.
 */
async function setup(client: Client, email: string) {
  const { user, project } = await owner(client, email)
  const a = await architecture(client, user, project.id)
  const b = await architecture(client, user, project.id)
  const c = await architecture(client, user, project.id)
  await Architecture.query().where('id', c.id).update({ modelLinkedAt: null })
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
        [{ from: 'web', to: 'api' }],
        {
          layout: { api: { x: 10, y: 20 }, web: { x: 30, y: 40 } },
        },
      ),
    )
  ).diagram
  const viewB = (await addView(client, user, b.id, SEQUENCE as never)).diagram
  const viewC = (await addView(client, user, c.id, c4([{ id: 'api', label: 'Other API' }]))).diagram

  await DiagramCodeLink.createMany([
    { diagramId: viewA.id, elementId: 'api', codeKey: 'apps/api/', status: 'confirmed' },
    { diagramId: viewC.id, elementId: 'api', codeKey: 'apps/api/', status: 'confirmed' },
  ])
  await finding(user, project, viewA.id, 'api')
  const decision = await createDecision(project, {
    title: 'Gateway in front',
    options: [{ name: 'Gateway' }],
    parts: [
      { diagramId: viewA.id, type: 'element', label: 'API' },
      { diagramId: viewB.id, type: 'element', label: 'API' },
      { diagramId: viewB.id, type: 'step', label: 'Client -> API: GET' },
    ],
  })
  if (decision === 'full' || 'refused' in decision) throw new Error('decision not created')
  const api = await elementOf(project.id, 'api')
  const rename = (key: string, elementId = api.id, as: User = user) =>
    client
      .put(`/projects/${project.id}/model/elements/${elementId}/key`)
      .headers(json)
      .loginAs(as)
      .json({ key })
  return { user, project, a, b, c, viewA, viewB, viewC, api, decision, rename }
}

const partsOf = async (decisionId: number) =>
  (await DecisionPart.query().where('decisionId', decisionId).orderBy('label', 'asc')).map(
    (part) => [part.diagramId, part.type, part.label],
  )

test.group('Model key change', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('rewrites the linked views, their links, findings and parts in one go', async ({
    client,
    assert,
  }) => {
    const { project, viewA, viewB, viewC, decision, rename } = await setup(
      client,
      'key-change@example.com',
    )
    const versionC = (await storedView(viewC.id)).version

    const response = await rename('gateway')

    response.assertStatus(200)
    assert.equal(response.body().element.key, 'gateway')
    assert.sameDeepMembers(response.body().views, [
      { id: viewA.id, version: viewA.version + 1 },
      { id: viewB.id, version: viewB.version + 1 },
    ])
    const storedA = await storedView(viewA.id)
    assert.equal(storedA.version, viewA.version + 1)
    assert.deepEqual(
      storedA.content?.kind === 'c4' ? storedA.content.elements.map((e) => e.id) : [],
      ['gateway', 'web'],
    )
    assert.deepEqual(storedA.content?.kind === 'c4' ? storedA.content.relations : [], [
      { from: 'web', to: 'gateway' },
    ])
    assert.deepEqual(storedA.content?.kind === 'c4' ? storedA.content.layout : {}, {
      gateway: { x: 10, y: 20 },
      web: { x: 30, y: 40 },
    })
    const storedB = await storedView(viewB.id)
    assert.equal(storedB.version, viewB.version + 1)
    assert.deepEqual(
      storedB.content?.kind === 'sequence' ? storedB.content.participants.map((p) => p.id) : [],
      ['client', 'gateway'],
    )
    // The unlinked architecture keeps its own `api`, its version and its link.
    const storedC = await storedView(viewC.id)
    assert.equal(storedC.version, versionC)
    assert.deepEqual(
      (
        await DiagramCodeLink.query()
          .whereIn('diagramId', [viewA.id, viewC.id])
          .orderBy('diagramId', 'asc')
      ).map((link) => [link.diagramId, link.elementId]),
      [
        [viewA.id, 'gateway'],
        [viewC.id, 'api'],
      ],
    )
    const [found] = await CodeReviewFinding.query().where('diagramId', viewA.id)
    assert.equal(found.elementId, 'gateway')
    // Parts are named as readers see the views: the participant shows its element's label, which
    // the key change keeps, so no part changes and none goes stale. Both element parts named one
    // linked element: they were stored as that element when the decision was saved (PR 6), and
    // the link keeps its id through the key change.
    assert.sameDeepMembers(await partsOf(decision.id), [[viewB.id, 'step', 'Client -> API: GET']])
    const named = await db.from('decision_elements').where('decision_id', decision.id)
    assert.deepEqual(
      named.map((row: { element_id: number }) => row.element_id),
      [(await elementOf(project.id, 'gateway')).id],
    )
    assert.equal((await elementOf(project.id, 'gateway')).label, 'API')
    const stale = (await projectDesignFindings(project.id)).filter(
      (finding) => finding.kind === DesignFindingKind.StalePart,
    )
    assert.deepEqual(stale, [])
  })

  test('leaves a box of another kind with that id, and the impact does not list it', async ({
    client,
    assert,
  }) => {
    const { user, project, a, viewA, viewB, api, rename } = await setup(
      client,
      'key-change-kind@example.com',
    )
    // A linked view draws `api` as a system: not the model's container `api`, so not linked.
    const other = (
      await addView(
        client,
        user,
        a.id,
        c4(
          [
            { id: 'api', kind: 'system', label: 'Partner API' },
            { id: 'web', label: 'Web' },
          ],
          [{ from: 'web', to: 'api', label: 'Calls' }],
        ),
      )
    ).diagram
    await DiagramCodeLink.create({
      diagramId: other.id,
      elementId: 'api',
      codeKey: 'apps/partner/',
      status: 'confirmed',
    })
    const before = await storedView(other.id)

    const impact = await client
      .get(`/projects/${project.id}/model/elements/${api.id}/impact`)
      .headers(json)
      .loginAs(user)
    const response = await rename('gateway')

    impact.assertStatus(200)
    response.assertStatus(200)
    const after = await storedView(other.id)
    assert.deepEqual(after.content, before.content)
    assert.equal(after.version, before.version)
    const [link] = await DiagramCodeLink.query().where('diagramId', other.id)
    assert.equal(link.elementId, 'api')
    assert.sameMembers(
      response.body().views.map((view: { id: number }) => view.id),
      [viewA.id, viewB.id],
    )
    assert.sameMembers(
      impact.body().keyChange.views.map((view: { diagramId: number }) => view.diagramId),
      [viewA.id, viewB.id],
    )
  })

  test('a view already using the new key refuses the whole change', async ({ client, assert }) => {
    const { user, project, a, viewA, viewB, decision, rename } = await setup(
      client,
      'key-change-in-use@example.com',
    )
    // A plain boundary is no element of the model, so the key is free there but not in A.
    const withBoundary = c4(
      [
        { id: 'api', label: 'API' },
        { id: 'web', label: 'Web' },
      ],
      [{ from: 'web', to: 'api' }],
      { boundaries: [{ id: 'gateway', label: 'Edge', kind: 'boundary' }] },
    )
    const saved = await client
      .patch(`/architectures/${a.id}/diagrams/${viewA.id}`)
      .headers(json)
      .loginAs(user)
      .json({ content: withBoundary, version: viewA.version })
    saved.assertStatus(200)
    const before = {
      a: await storedView(viewA.id),
      b: await storedView(viewB.id),
      parts: await partsOf(decision.id),
    }

    const response = await rename('gateway')

    response.assertStatus(409)
    assert.equal(response.body().error.diagramId, viewA.id)
    assert.equal(response.body().error.code, 'key_in_use')
    assert.include(response.body().error.message, 'View')
    const afterA = await storedView(viewA.id)
    const afterB = await storedView(viewB.id)
    assert.equal(afterA.version, before.a.version)
    assert.deepEqual(afterA.content, before.a.content)
    assert.equal(afterB.version, before.b.version)
    assert.deepEqual(afterB.content, before.b.content)
    assert.deepEqual(await partsOf(decision.id), before.parts)
    assert.equal((await elementOf(project.id, 'api')).key, 'api')
    const [link] = await DiagramCodeLink.query().where('diagramId', viewA.id)
    assert.equal(link.elementId, 'api')
  })

  test('a refusal after the views were rewritten rolls everything back', async ({
    client,
    assert,
  }) => {
    const { user, project, viewA, viewB, decision, rename } = await setup(
      client,
      'key-change-rollback@example.com',
    )
    // A broken rule left in the model by a writer that skipped the service: the key's own write,
    // the last step, refuses it.
    const person = await ModelElement.create({
      projectId: project.id,
      userId: user.id,
      key: 'buyer',
      kind: 'person',
      label: 'Buyer',
      external: false,
      status: 'current',
      tags: [],
      links: [],
    })
    await ModelElement.create({
      projectId: project.id,
      userId: user.id,
      key: 'cart',
      kind: 'component',
      parentId: person.id,
      label: 'Cart',
      external: false,
      status: 'current',
      tags: [],
      links: [],
    })
    const before = {
      a: await storedView(viewA.id),
      b: await storedView(viewB.id),
      parts: await partsOf(decision.id),
    }

    const response = await rename('gateway')

    response.assertStatus(422)
    assert.include(
      response.body().error.problems.map((problem: { code: string }) => problem.code),
      'parent_kind',
    )
    const afterA = await storedView(viewA.id)
    assert.equal(afterA.version, before.a.version)
    assert.deepEqual(afterA.content, before.a.content)
    assert.equal((await storedView(viewB.id)).version, before.b.version)
    assert.deepEqual(await partsOf(decision.id), before.parts)
    const [link] = await DiagramCodeLink.query().where('diagramId', viewA.id)
    assert.equal(link.elementId, 'api')
    const [found] = await CodeReviewFinding.query().where('diagramId', viewA.id)
    assert.equal(found.elementId, 'api')
    assert.equal((await elementOf(project.id, 'api')).key, 'api')
  })

  test('refuses a key that is not one or already in the model, writing nothing', async ({
    client,
    assert,
  }) => {
    const { project, viewA, rename } = await setup(client, 'key-change-invalid@example.com')

    for (const [key, code] of [
      ['not valid', 'invalid_key'],
      ['title', 'invalid_key'],
      ['web', 'duplicate_key'],
    ] as const) {
      const response = await rename(key)
      response.assertStatus(422)
      assert.deepEqual(
        response.body().error.problems.map((problem: { code: string }) => problem.code),
        [code],
      )
    }
    assert.equal((await storedView(viewA.id)).version, viewA.version)
    assert.equal((await elementOf(project.id, 'api')).key, 'api')
  })

  test('answers 404 with the flag off, for another account and for another project', async ({
    client,
  }) => {
    const { api, rename } = await setup(client, 'key-change-404@example.com')
    const other = await owner(client, 'key-change-404-other@example.com')
    const otherArchitecture = await architecture(client, other.user, other.project.id)
    await addView(client, other.user, otherArchitecture.id, c4([{ id: 'x', label: 'X' }]))
    const otherElement = await elementOf(other.project.id, 'x')

    // Another account on this project, and an element of another project on this one.
    ;(await rename('gateway', api.id, other.user)).assertStatus(404)
    ;(await rename('gateway', otherElement.id)).assertStatus(404)

    const off = await owner(client, 'key-change-404-off@example.com', { model: false })
    const offResponse = await client
      .put(`/projects/${off.project.id}/model/elements/${api.id}/key`)
      .headers(json)
      .loginAs(off.user)
      .json({ key: 'gateway' })
    offResponse.assertStatus(404)
  })

  test('a pending assistant change on a rewritten view turns stale', async ({ client, assert }) => {
    const { user, a, viewA, rename } = await setup(client, 'key-change-stale@example.com')
    const stored = await storedView(viewA.id)
    const conversation = await AssistantConversation.create({ userId: user.id, title: '' })
    const message = await AssistantMessage.create({
      conversationId: conversation.id,
      architectureId: a.id,
      role: AssistantRole.Assistant,
      content: 'Done.',
      changes: [
        {
          op: 'update',
          diagramId: viewA.id,
          kind: 'c4',
          title: stored.title,
          format: stored.format,
          before: stored.content,
          after: c4([{ id: 'api', label: 'Backend' }]),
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
    ;(await rename('gateway')).assertStatus(200)

    const accepted = await client
      .post(
        `/architectures/${a.id}/assistant/conversations/${conversation.id}/messages/${message.id}/changes/0/accept`,
      )
      .headers(json)
      .loginAs(user)

    accepted.assertStatus(409)
    assert.equal(accepted.body().error.code, 'stale')
    const after = await storedView(viewA.id)
    assert.equal(after.version, stored.version + 1)
    assert.equal(after.content?.kind === 'c4' ? after.content.elements[0].id : '', 'gateway')
  })
})
