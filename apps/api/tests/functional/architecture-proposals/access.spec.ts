import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { CreatedApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import type User from '#app/users/models/user'
import {
  itemsOf,
  paymentsBatch,
  proposalSetup,
  propose,
} from '#tests/helpers/architecture-proposals'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { json } from '#tests/helpers/model-views'

type Client = Parameters<typeof proposalSetup>[0]

const OFF = { enabled: false, rollout: 0, rules: [] }

/** Every route of the proposals, as `[method, path, body]` for a proposal and one operation. */
function routes(projectId: number, proposalId: number, itemId: number) {
  return [
    ['get', `/projects/${projectId}/proposals`, undefined],
    ['get', `/projects/${projectId}/proposals/count`, undefined],
    ['get', `/proposals/${proposalId}`, undefined],
    ['post', `/proposals/${proposalId}/reject-rest`, {}],
    ['post', `/proposal-items/${itemId}/accept`, {}],
    ['post', `/proposal-items/${itemId}/reject`, {}],
    ['patch', `/proposal-items/${itemId}`, { label: 'Payments' }],
    ['post', `/proposal-items/${itemId}/propose-again`, {}],
  ] as const
}

async function call(
  client: Client,
  [method, path, body]: ReturnType<typeof routes>[number],
  as: { user?: User; bearer?: string },
) {
  let request = client[method](path).headers(json)
  if (as.user) request = request.loginAs(as.user)
  if (as.bearer) request = request.header('authorization', `Bearer ${as.bearer}`)
  if (body) request = request.json(body)
  return request
}

test.group('Architecture proposals - access', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('an API token, even with write, gets 401 on every route', async ({ client, assert }) => {
    const { user, project, components } = await proposalSetup(client, 'proposals-token@example.com')
    const { proposal } = await propose(project, paymentsBatch(components.id))
    const [item] = await itemsOf(proposal)
    const token = await client
      .post('/account/api-tokens')
      .headers(json)
      .loginAs(user)
      .json({ name: 'Agent', abilities: ['read', 'write'], expiresInDays: 30 })
    token.assertStatus(201)
    const bearer = (token.body() as CreatedApiTokenOutput).secret

    for (const route of routes(project.id, proposal.id, item.id)) {
      const answer = await call(client, route, { bearer })
      assert.equal(answer.status(), 401, `${route[0]} ${route[1]}`)
    }
    assert.deepEqual(
      (await itemsOf(proposal)).map((row) => row.status),
      ['pending', 'pending', 'pending'],
    )
  })

  test("another account's project or proposal reads as 404", async ({ client, assert }) => {
    const { project, components } = await proposalSetup(client, 'proposals-owner@example.com')
    const { proposal } = await propose(project, paymentsBatch(components.id))
    const [item] = await itemsOf(proposal)
    const { user: stranger } = await proposalSetup(client, 'proposals-stranger@example.com')

    for (const route of routes(project.id, proposal.id, item.id)) {
      const answer = await call(client, route, { user: stranger })
      assert.equal(answer.status(), 404, `${route[0]} ${route[1]}`)
    }
    assert.equal((await itemsOf(proposal))[0].status, 'pending')
  })

  test('either flag off answers 404 on every route', async ({ client, assert }) => {
    const { user, project, components } = await proposalSetup(client, 'proposals-flags@example.com')
    const { proposal } = await propose(project, paymentsBatch(components.id))
    const [item] = await itemsOf(proposal)
    const all = routes(project.id, proposal.id, item.id)

    await updateFlag(FeatureFlagKey.ArchitectureAgents, OFF, user)
    for (const route of all) {
      assert.equal((await call(client, route, { user })).status(), 404, `agents off: ${route[1]}`)
    }
    await updateFlag(
      FeatureFlagKey.ArchitectureAgents,
      { ...OFF, enabled: true, rollout: 100 },
      user,
    )
    await updateFlag(FeatureFlagKey.ArchitectureModel, OFF, user)
    for (const route of all) {
      assert.equal((await call(client, route, { user })).status(), 404, `model off: ${route[1]}`)
    }
  })

  test('the list filters by status and origin, and the count says what waits', async ({
    client,
    assert,
  }) => {
    const { user, project, components } = await proposalSetup(client, 'proposals-list@example.com')
    const { proposal } = await propose(project, paymentsBatch(components.id))
    const { proposal: other } = await propose(project, [
      { op: 'create_element', key: 'worker', kind: 'container', label: 'Worker' },
    ])
    const [worker] = await itemsOf(other)
    ;(
      await client.post(`/proposal-items/${worker.id}/reject`).headers(json).loginAs(user)
    ).assertStatus(200)

    const pending = await client
      .get(`/projects/${project.id}/proposals`)
      .qs({ status: 'pending' })
      .headers(json)
      .loginAs(user)
    pending.assertStatus(200)
    assert.deepEqual(
      pending.body().data.map((row: { id: number }) => row.id),
      [proposal.id],
    )
    assert.equal(pending.body().meta.total, 1)
    assert.lengthOf(pending.body().data[0].items, 3)
    const code = await client
      .get(`/projects/${project.id}/proposals`)
      .qs({ origin: 'code' })
      .headers(json)
      .loginAs(user)
    assert.equal(code.body().meta.total, 0)

    const count = await client
      .get(`/projects/${project.id}/proposals/count`)
      .headers(json)
      .loginAs(user)
    count.assertStatus(200)
    assert.deepEqual(count.body(), { proposals: 1, operations: 3, decisions: 0 })
  })
})
