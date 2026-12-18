import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import AgentConfigGeneration from '#app/agent-configs/models/agent-config-generation'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { createElement, createRelation, updateElement } from '#app/model/services/model-writes'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { elementOf, json, ON } from '#tests/helpers/model-views'

type Client = TestContext['client']

/** An owner (with the model's flag unless `model: false`), a project and its conventions. */
async function setup(client: Client, { model = true } = {}) {
  const user = await User.create({
    email: `model-agents-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  if (model) await updateFlag(FeatureFlagKey.ArchitectureModel, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  const created = await client
    .post('/agent-configs')
    .headers(json)
    .loginAs(user)
    .json({ name: 'Shop conventions', projectId: project.id, targets: ['generic'] })
  created.assertStatus(201)
  return { user, project, configId: created.body().config.id as number }
}

/** A system, a container in it, an external system called by it and a deprecated container. */
async function seedModel(project: Project) {
  const write = async <T>(result: Promise<{ ok: true; value: T } | { ok: false }>) => {
    const outcome = await result
    if (!outcome.ok) throw new Error('model write refused')
    return outcome.value
  }
  const shop = await write(createElement(project, { key: 'shop', kind: 'system', label: 'Shop' }))
  const api = await write(
    createElement(project, {
      key: 'api',
      kind: 'container',
      label: 'API',
      technology: 'AdonisJS',
      parentId: shop.id,
    }),
  )
  const psp = await write(
    createElement(project, { key: 'psp', kind: 'system', label: 'Payments', external: true }),
  )
  await write(
    createElement(project, {
      key: 'legacy',
      kind: 'container',
      label: 'Legacy *API*',
      status: 'deprecated',
    }),
  )
  await write(createRelation(project, { fromId: api.id, toId: psp.id, label: 'Charges' }))
  return { api }
}

async function agentsMd(client: Client, user: User, configId: number) {
  const generated = await client
    .post(`/agent-configs/${configId}/generations`)
    .headers(json)
    .loginAs(user)
  generated.assertStatus(201)
  const files = generated.body().generations[0].files as { path: string; content: string }[]
  return files.find((file) => file.path === 'AGENTS.md')?.content ?? ''
}

test.group('Architecture model - agent conventions', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('writes the model at the top of the Architecture section of AGENTS.md', async ({
    client,
    assert,
  }) => {
    const { user, project, configId } = await setup(client)
    await seedModel(project)

    const content = await agentsMd(client, user, configId)

    assert.include(
      content,
      '## Architecture\n\n- Systems of the architecture model, by the key its views use: **Payments** (`psp`, external), **Shop** (`shop`).\n- Containers: **API** (`api`, AdonisJS, in `shop`).\n- Relations: `api` → `psp` (Charges), `shop` → `psp` (Charges).\n- Do not add new calls to: **Legacy \\*API\\*** (`legacy`, container).',
    )
  })

  test('leaves the model out while the flag is off, or for a project without one', async ({
    client,
    assert,
  }) => {
    // The flag's state is the instance's: the project without a model comes once it is on.
    const off = await setup(client, { model: false })
    await seedModel(off.project)
    const unchanged = async ({ user, configId }: { user: User; configId: number }) => {
      const content = await agentsMd(client, user, configId)
      assert.notInclude(content, 'Systems of the architecture model')
      assert.notInclude(content, 'Do not add new calls to')
      const generation = await AgentConfigGeneration.query()
        .where('agentConfigId', configId)
        .orderBy('id', 'desc')
        .firstOrFail()
      assert.notProperty(generation.inputs.project, 'model')
    }
    await unchanged(off)
    await unchanged(await setup(client))
  })

  test('lists the relations implied by components, each once with the stored ones', async ({
    client,
    assert,
  }) => {
    const { user, project, configId } = await setup(client)
    const { api } = await seedModel(project)
    const write = async <T>(result: Promise<{ ok: true; value: T } | { ok: false }>) => {
      const outcome = await result
      if (!outcome.ok) throw new Error('model write refused')
      return outcome.value
    }
    const shop = api.parentId as number
    const worker = await write(
      createElement(project, { key: 'worker', kind: 'container', label: 'Worker', parentId: shop }),
    )
    const orders = await write(
      createElement(project, {
        key: 'orders',
        kind: 'component',
        label: 'Orders',
        parentId: api.id,
      }),
    )
    const jobs = await write(
      createElement(project, {
        key: 'jobs',
        kind: 'component',
        label: 'Jobs',
        parentId: worker.id,
      }),
    )
    const psp = await elementOf(project.id, 'psp')
    await write(createRelation(project, { fromId: orders.id, toId: jobs.id, label: 'Queues' }))
    await write(createRelation(project, { fromId: orders.id, toId: psp.id, label: 'Charges' }))

    const content = await agentsMd(client, user, configId)

    // api → psp is stored and implied: once. shop → psp and api → worker come from components.
    assert.include(
      content,
      '- Relations: `api` → `psp` (Charges), `api` → `worker` (Queues), `shop` → `psp` (Charges).\n',
    )
  })

  test('marks the latest generation stale when the model changes', async ({ client, assert }) => {
    const { user, project, configId } = await setup(client)
    const { api } = await seedModel(project)
    await agentsMd(client, user, configId)

    const renamed = await updateElement(project, api.id, { label: 'Backend' })
    assert.isTrue(renamed.ok)

    const detail = await client.get(`/agent-configs/${configId}`).headers(json).loginAs(user)
    assert.deepEqual(detail.body().impacts[0].impact, {
      stale: true,
      changedSlots: [],
      files: [{ path: 'AGENTS.md', sections: ['Architecture'], change: 'modified' }],
    })
  })
})
