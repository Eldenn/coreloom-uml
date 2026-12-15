import { test } from '@japa/runner'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { ARCHITECTURE_TOOLS, McpTool } from '#app/mcp/constants/mcp'
import { registerArchitectureTools } from '#app/mcp/services/mcp-architecture'
import { proposeArchitectureChangeInput } from '#app/mcp/validators/mcp-input'
import type User from '#app/users/models/user'

/** The tools of `registerArchitectureTools` as an MCP client lists them (nothing is called). */
async function listed(write: boolean) {
  const server = new McpServer({ name: 'spec', version: '1.0.0' })
  registerArchitectureTools(server, {} as User, { write, token: { id: 1, name: 'Agent' } })
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  const client = new Client({ name: 'spec', version: '1.0.0' })
  await client.connect(clientSide)
  try {
    return (await client.listTools()).tools
  } finally {
    await client.close()
    await server.close()
  }
}

const input = z.object(proposeArchitectureChangeInput)

test.group('MCP architecture tools: arguments', () => {
  test('lists the proposal tool only with write, and publishes every operation an agent sends', async ({
    assert,
  }) => {
    assert.deepEqual(
      (await listed(false)).map((tool) => tool.name),
      [McpTool.ListArchitectureProposals],
    )
    const tools = await listed(true)
    assert.sameMembers(
      tools.map((tool) => tool.name),
      [...ARCHITECTURE_TOOLS],
    )

    const propose = tools.find((tool) => tool.name === McpTool.ProposeArchitectureChange)
    const changes = propose?.inputSchema.properties?.changes as {
      type: string
      items: {
        oneOf?: { properties: { op: { const: string } } }[]
        anyOf?: { properties: { op: { const: string } } }[]
      }
    }
    assert.equal(changes.type, 'array')
    const options = changes.items.oneOf ?? changes.items.anyOf ?? []
    const ops = options.map((option) => option.properties.op.const)
    assert.includeMembers(ops, [
      'create_element',
      'update_element',
      'deprecate_element',
      'create_relation',
      'update_relation',
      'remove_relation',
      'add_to_view',
      'remove_from_view',
    ])
    // An agent links no code, and deletes no element.
    assert.notInclude(ops, 'link_code')
    assert.notInclude(JSON.stringify(changes.items), '"$schema"')
    assert.sameMembers(propose?.inputSchema.required ?? [], ['projectId', 'summary', 'changes'])
  })

  test('leaves the batch as sent to createProposal: nothing in it is refused or changed here', ({
    assert,
  }) => {
    const batch = {
      projectId: 1,
      summary: '  ',
      changes: [
        { op: 'link_code', key: 'x' },
        { op: 'create_element', key: 'k', label: 'ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
        { unknownField: true },
        'not an operation',
      ],
    }
    const parsed = input.safeParse(batch)
    assert.isTrue(parsed.success)
    assert.deepEqual(parsed.data, batch)
  })

  test('bounds where the change was made, with messages that repeat no value', ({ assert }) => {
    const base = { projectId: 1, summary: 'Payments', changes: [] }
    assert.isTrue(input.safeParse({ ...base, branch: 'feat/payments', commit: 'abc1234' }).success)

    for (const extra of [
      { branch: 'has space' },
      { branch: 'bidi\u202emark' },
      { branch: 'x'.repeat(201) },
      { commit: 'not-a-sha-value' },
      { commit: 'abc' },
      // Git writes a commit id in lowercase, and `createProposal` takes no other.
      { commit: 'ABC1234' },
    ]) {
      const parsed = input.safeParse({ ...base, ...extra })
      assert.isFalse(parsed.success, JSON.stringify(extra))
      const value = Object.values(extra)[0] as string
      assert.notInclude(JSON.stringify(parsed.error?.issues), value)
    }
  })
})
