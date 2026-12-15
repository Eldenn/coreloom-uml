import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import Decision from '#app/decisions/models/decision'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { createElement, createRelation, updateElement } from '#app/model/services/model-writes'
import Requirement from '#app/requirements/models/requirement'
import type User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { addView, architecture, c4, elementOf, json, ON, owner } from '#tests/helpers/model-views'

type Client = Parameters<typeof owner>[0]

const MODEL_KINDS = [
  'element_in_no_view',
  'container_without_technology',
  'container_without_system',
  'component_without_container',
  'relation_without_label',
  'relation_in_no_view',
  'deprecated_still_called',
]

/**
 * A linked view drawing the shop's `api` (Go) and a `worker` without technology or system, called
 * without a label; and in the model only, a deprecated `legacy` container that `api` still calls.
 */
async function setup(client: Client, email: string) {
  const { user, project } = await owner(client, email)
  await updateFlag(FeatureFlagKey.DesignRecords, ON, user)
  const linked = await architecture(client, user, project.id)
  await addView(
    client,
    user,
    linked.id,
    c4(
      [
        { id: 'api', label: 'API', technology: 'Go', boundary: 'shop' },
        { id: 'worker', label: 'Worker' },
      ],
      [{ from: 'api', to: 'worker' }],
      { boundaries: [{ id: 'shop', label: 'Shop', kind: 'system' }] },
    ),
  )
  const legacy = await createElement(project, {
    key: 'legacy',
    kind: 'container',
    label: 'Legacy',
    technology: 'PHP',
    status: 'deprecated',
  })
  if (!legacy.ok) throw new Error('legacy not created')
  const api = await elementOf(project.id, 'api')
  const calls = await createRelation(project, {
    fromId: api.id,
    toId: legacy.value.id,
    label: 'Calls',
  })
  if (!calls.ok) throw new Error('relation not created')
  const review = () =>
    client.get(`/projects/${project.id}/design-review`).headers(json).loginAs(user)
  const sheet = (elementId: number) =>
    client.get(`/projects/${project.id}/model/elements/${elementId}`).headers(json).loginAs(user)
  return { user, project, legacy: legacy.value, api, review, sheet }
}

type Finding = {
  kind: string
  elementKey?: string
  elementId?: number
  keys?: string[]
  subject: string
}

const modelFindings = (body: { findings: Finding[] }) =>
  body.findings.filter((finding) => MODEL_KINDS.includes(finding.kind))

const turnOff = (key: FeatureFlagKey, user: User) =>
  updateFlag(key, { ...ON, enabled: false }, user)

test.group('Design review - the architecture model signals', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('lists the model signals with the element each is about', async ({ client, assert }) => {
    const { project, legacy, api, review } = await setup(client, 'signals@example.com')
    const worker = await elementOf(project.id, 'worker')

    const response = await review()

    response.assertStatus(200)
    const found = modelFindings(response.body())
    assert.sameMembers(
      found.map((finding) => `${finding.kind}:${finding.elementKey}`),
      [
        'element_in_no_view:legacy',
        'container_without_technology:worker',
        'container_without_system:legacy',
        'container_without_system:worker',
        'relation_without_label:api',
        'relation_in_no_view:api',
        'deprecated_still_called:legacy',
      ],
    )
    const about = (kind: string) => found.find((finding) => finding.kind === kind)
    assert.deepInclude(about('relation_without_label'), {
      subject: 'API → Worker',
      elementId: api.id,
      keys: ['api', 'worker'],
      requirementId: null,
      decisionId: null,
    })
    assert.equal(about('relation_in_no_view')?.subject, 'API → Legacy: Calls')
    assert.deepEqual(about('relation_in_no_view')?.keys, ['api', 'legacy'])
    assert.deepInclude(about('container_without_technology'), {
      subject: 'Worker',
      elementId: worker.id,
      keys: ['worker'],
    })
    assert.equal(about('deprecated_still_called')?.elementId, legacy.id)
  })

  test('drops a signal once the model holds what it lacked', async ({ client, assert }) => {
    const { project, review } = await setup(client, 'signals-fixed@example.com')
    const worker = await elementOf(project.id, 'worker')
    const shop = await elementOf(project.id, 'shop')

    const fixed = await updateElement(project, worker.id, {
      technology: 'Node.js',
      parentId: shop.id,
    })
    assert.isTrue(fixed.ok)

    const kinds = modelFindings((await review()).body()).map(
      (finding) => `${finding.kind}:${finding.elementKey}`,
    )
    assert.notInclude(kinds, 'container_without_technology:worker')
    assert.notInclude(kinds, 'container_without_system:worker')
    assert.include(kinds, 'container_without_system:legacy')
  })

  test("answers none while the model's flag is off, and nothing else changes", async ({
    client,
    assert,
  }) => {
    const { user, review } = await setup(client, 'signals-off@example.com')
    const on = (await review()).body().findings as Finding[]

    await turnOff(FeatureFlagKey.ArchitectureModel, user)
    const off = await review()

    off.assertStatus(200)
    assert.deepEqual(modelFindings(off.body()), [])
    assert.deepEqual(
      off.body().findings,
      on.filter((finding) => !MODEL_KINDS.includes(finding.kind)),
    )
    await turnOff(FeatureFlagKey.DesignRecords, user)
    ;(await review()).assertStatus(404)
  })
})

test.group('Model element sheet - decisions and signals', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('lists the reviewed decisions naming it, their requirements, and its signals', async ({
    client,
    assert,
  }) => {
    const { user, project, legacy, sheet } = await setup(client, 'sheet-design@example.com')
    const requirement = await Requirement.create({
      projectId: project.id,
      userId: user.id,
      category: 'availability',
      priority: 'must',
      statement: 'Payments keep working while Legacy is retired.',
      measure: null,
    })
    const named = await client
      .post(`/projects/${project.id}/decisions`)
      .headers(json)
      .loginAs(user)
      .json({
        title: 'Retire Legacy',
        options: [{ name: 'Strangle it' }],
        requirementIds: [requirement.id],
        elements: [legacy.id],
      })
    named.assertStatus(201)
    // A coding agent's proposal naming it waits for the owner's review: not listed.
    const proposal = await Decision.create({
      projectId: project.id,
      userId: user.id,
      title: 'Keep Legacy',
      context: null,
      options: [{ name: 'Keep', pros: null, cons: null }],
      chosen: null,
      consequences: null,
      status: 'proposed',
      supersededById: null,
      origin: 'agent',
    })
    await db.table('decision_elements').insert({ decision_id: proposal.id, element_id: legacy.id })

    const response = await sheet(legacy.id)

    response.assertStatus(200)
    assert.deepEqual(response.body().decisions, [
      {
        id: named.body().decision.id,
        title: 'Retire Legacy',
        status: 'proposed',
        requirements: [
          {
            id: requirement.id,
            statement: 'Payments keep working while Legacy is retired.',
            priority: 'must',
          },
        ],
      },
    ])
    assert.sameDeepMembers(response.body().signals, [
      { kind: 'element_in_no_view', subject: 'Legacy', keys: ['legacy'] },
      { kind: 'container_without_system', subject: 'Legacy', keys: ['legacy'] },
      { kind: 'relation_in_no_view', subject: 'API → Legacy: Calls', keys: ['api', 'legacy'] },
      {
        kind: 'deprecated_still_called',
        subject: 'API → Legacy: Calls',
        keys: ['legacy', 'api'],
      },
    ])

    await turnOff(FeatureFlagKey.DesignRecords, user)
    const hidden = (await sheet(legacy.id)).body()
    assert.notProperty(hidden, 'decisions')
    assert.notProperty(hidden, 'signals')
  })
})
