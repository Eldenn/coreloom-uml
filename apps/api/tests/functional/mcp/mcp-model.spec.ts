import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { MCP_MODEL_MAX, McpTool, MODEL_TOOLS } from '#app/mcp/constants/mcp'
import { createElement, createRelation, updateElement } from '#app/model/services/model-writes'
import type Project from '#app/projects/models/project'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { addView, architecture, c4, elementOf, owner } from '#tests/helpers/model-views'

type Client = TestContext['client']

const OFF = { enabled: false, rollout: 0, rules: [] }

function rpc(client: Client, secret: string, method: string, params: object = {}) {
  return client
    .post('/mcp')
    .header('accept', 'application/json, text/event-stream')
    .header('authorization', `Bearer ${secret}`)
    .json({ jsonrpc: '2.0', id: 1, method, params })
}

async function callTool(client: Client, secret: string, name: McpTool, args: object) {
  const response = await rpc(client, secret, 'tools/call', { name, arguments: args })
  response.assertStatus(200)
  return response.body().result as { content: { text: string }[]; isError?: true }
}

async function toolNames(client: Client, secret: string): Promise<string[]> {
  const response = await rpc(client, secret, 'tools/list')
  response.assertStatus(200)
  return (response.body().result.tools as { name: string }[]).map((tool) => tool.name)
}

const write = async <T>(result: Promise<{ ok: true; value: T } | { ok: false }>) => {
  const outcome = await result
  if (!outcome.ok) throw new Error('model write refused')
  return outcome.value
}

/**
 * A linked view drawing `api` and `db` (containers, `api` → `db`), both put in the system `shop`,
 * and `api` calling the external system `psp`: `shop` → `psp` is implied.
 */
async function seed(client: Client, email: string) {
  const { user, project, secret } = await owner(client, email)
  const linked = await architecture(client, user, project.id)
  const { diagram } = await addView(
    client,
    user,
    linked.id,
    c4(
      [
        { id: 'api', label: 'API', technology: 'AdonisJS' },
        { id: 'db', label: 'Database' },
      ],
      [{ from: 'api', to: 'db', label: 'Reads' }],
    ),
  )
  const shop = await write(createElement(project, { key: 'shop', kind: 'system', label: 'Shop' }))
  const psp = await write(
    createElement(project, { key: 'psp', kind: 'system', label: 'Payments', external: true }),
  )
  for (const key of ['api', 'db']) {
    const element = await elementOf(project.id, key)
    await write(updateElement(project, element.id, { parentId: shop.id }))
  }
  const api = await elementOf(project.id, 'api')
  await write(createRelation(project, { fromId: api.id, toId: psp.id, label: 'Charges' }))
  return { user, project, secret, diagramId: diagram.id, architectureId: linked.id }
}

test.group('MCP server - architecture model', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('get_model answers the model as a tree, implied relations marked', async ({
    client,
    assert,
  }) => {
    const { project, secret } = await seed(client, 'mcp-model-tree@example.com')

    const result = await callTool(client, secret, McpTool.GetModel, { projectId: project.id })

    assert.isUndefined(result.isError)
    const body = JSON.parse(result.content[0]?.text ?? '')
    assert.equal(body.projectId, project.id)
    assert.isNumber(body.modelRevision)
    assert.deepEqual(body.elements, [
      { key: 'psp', kind: 'system', label: 'Payments', status: 'current', external: true },
      {
        key: 'shop',
        kind: 'system',
        label: 'Shop',
        status: 'current',
        children: [
          {
            key: 'api',
            kind: 'container',
            label: 'API',
            technology: 'AdonisJS',
            status: 'current',
          },
          { key: 'db', kind: 'container', label: 'Database', status: 'current' },
        ],
      },
    ])
    assert.deepEqual(body.relations, [
      { from: 'api', to: 'db', label: 'Reads' },
      { from: 'api', to: 'psp', label: 'Charges' },
      { from: 'shop', to: 'psp', label: 'Charges', implied: true },
    ])
    assert.deepEqual(body.leftOut, { elements: 0, relations: 0 })

    const under = await callTool(client, secret, McpTool.GetModel, {
      projectId: project.id,
      under: 'shop',
    })
    const subtree = JSON.parse(under.content[0]?.text ?? '')
    assert.deepEqual(
      subtree.elements.map((element: { key: string }) => element.key),
      ['shop'],
    )
    assert.deepEqual(subtree.relations, [{ from: 'api', to: 'db', label: 'Reads' }])

    const unknown = await callTool(client, secret, McpTool.GetModel, {
      projectId: project.id,
      under: 'nothing',
    })
    assert.isTrue(unknown.isError)
    assert.equal(unknown.content[0]?.text, 'Element not found')
  })

  test(`get_model answers at most ${MCP_MODEL_MAX} elements and counts the rest`, async ({
    client,
    assert,
  }) => {
    const { project, secret } = await owner(client, 'mcp-model-bound@example.com')
    const ids = new Map<string, number>()
    for (let index = 0; index < MCP_MODEL_MAX + 3; index++) {
      const key = `s${String(index).padStart(2, '0')}`
      const element = await write(
        createElement(project as Project, {
          key,
          kind: 'system',
          label: `System ${String(index)}`,
        }),
      )
      ids.set(key, element.id)
    }
    // One between two systems answered, two touching a system left out (s40 to s42 are).
    for (const [from, to] of [
      ['s00', 's01'],
      ['s00', 's42'],
      ['s41', 's42'],
    ]) {
      await write(
        createRelation(project as Project, {
          fromId: ids.get(from) as number,
          toId: ids.get(to) as number,
          label: 'Calls',
        }),
      )
    }

    const result = await callTool(client, secret, McpTool.GetModel, { projectId: project.id })

    const body = JSON.parse(result.content[0]?.text ?? '')
    assert.lengthOf(body.elements, MCP_MODEL_MAX)
    assert.deepEqual(body.relations, [{ from: 's00', to: 's01', label: 'Calls' }])
    assert.deepEqual(body.leftOut, { elements: 3, relations: 2 })
  })

  test('get_element answers an element with its relations and the views that draw it', async ({
    client,
    assert,
  }) => {
    const { project, secret, diagramId, architectureId } = await seed(
      client,
      'mcp-model-element@example.com',
    )

    const api = await callTool(client, secret, McpTool.GetElement, {
      projectId: project.id,
      key: 'api',
    })
    const shop = await callTool(client, secret, McpTool.GetElement, {
      projectId: project.id,
      key: 'shop',
    })
    const unknown = await callTool(client, secret, McpTool.GetElement, {
      projectId: project.id,
      key: 'nothing',
    })

    assert.deepEqual(JSON.parse(api.content[0]?.text ?? ''), {
      key: 'api',
      kind: 'container',
      label: 'API',
      technology: 'AdonisJS',
      status: 'current',
      parent: 'shop',
      children: [],
      outgoing: [
        { to: 'db', label: 'Reads' },
        { to: 'psp', label: 'Charges' },
      ],
      incoming: [],
      views: [
        {
          architectureId,
          architectureTitle: 'Shop',
          diagramId,
          title: 'View',
          kind: 'c4',
          level: 'container',
          asBoundary: false,
        },
      ],
      viewCount: 1,
    })
    const shopBody = JSON.parse(shop.content[0]?.text ?? '')
    assert.deepEqual(shopBody.children, ['api', 'db'])
    assert.deepEqual(shopBody.outgoing, [{ to: 'psp', label: 'Charges', implied: true }])
    assert.isTrue(unknown.isError)
    assert.equal(unknown.content[0]?.text, 'Element not found')
  })

  test('get_element names the decisions that name the element, with design-records on', async ({
    client,
    assert,
  }) => {
    const { user, project, secret } = await seed(client, 'mcp-model-decisions@example.com')
    await updateFlag(FeatureFlagKey.DesignRecords, { ...OFF, enabled: true, rollout: 100 }, user)
    const api = await elementOf(project.id, 'api')
    const named = await client
      .post(`/projects/${project.id}/decisions`)
      .headers({ accept: 'application/json' })
      .loginAs(user)
      .json({
        title: 'How does the API scale?',
        options: [{ name: 'Stateless' }],
        elements: [api.id],
      })
    named.assertStatus(201)
    const unrelated = await client
      .post(`/projects/${project.id}/decisions`)
      .headers({ accept: 'application/json' })
      .loginAs(user)
      .json({ title: 'Unrelated', options: [{ name: 'A' }] })
    unrelated.assertStatus(201)

    const result = await callTool(client, secret, McpTool.GetElement, {
      projectId: project.id,
      key: 'api',
    })

    const body = JSON.parse(result.content[0]?.text ?? '')
    assert.deepEqual(body.decisions, [
      {
        id: named.body().decision.id,
        title: 'How does the API scale?',
        status: 'proposed',
        requirements: [],
      },
    ])

    await updateFlag(FeatureFlagKey.DesignRecords, OFF, user)
    const off = await callTool(client, secret, McpTool.GetElement, {
      projectId: project.id,
      key: 'api',
    })
    assert.notProperty(JSON.parse(off.content[0]?.text ?? ''), 'decisions')
  })

  test('reads another account’s project as not found', async ({ client, assert }) => {
    const { secret } = await owner(client, 'mcp-model-reader@example.com')
    const other = await seed(client, 'mcp-model-other@example.com')

    for (const [name, args] of [
      [McpTool.GetModel, { projectId: other.project.id }],
      [McpTool.GetElement, { projectId: other.project.id, key: 'api' }],
    ] as const) {
      const result = await callTool(client, secret, name, args)
      assert.isTrue(result.isError)
      assert.equal(result.content[0]?.text, 'Project not found')
    }
  })

  test('lists the model tools only with both flags on', async ({ client, assert }) => {
    const { user, project, secret } = await seed(client, 'mcp-model-flags@example.com')
    for (const name of MODEL_TOOLS) assert.include(await toolNames(client, secret), name)

    await updateFlag(FeatureFlagKey.ArchitectureModel, OFF, user)
    const names = await toolNames(client, secret)
    for (const name of MODEL_TOOLS) assert.notInclude(names, name)
    const call = await rpc(client, secret, 'tools/call', {
      name: McpTool.GetModel,
      arguments: { projectId: project.id },
    })
    assert.isTrue(call.body().error !== undefined || call.body().result?.isError === true)

    await updateFlag(
      FeatureFlagKey.ArchitectureModel,
      { ...OFF, enabled: true, rollout: 100 },
      user,
    )
    await updateFlag(FeatureFlagKey.McpServer, OFF, user)
    ;(await rpc(client, secret, 'tools/list')).assertStatus(404)
  })
})
