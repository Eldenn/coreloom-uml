import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { DateTime } from 'luxon'
import type { CreatedApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import {
  ARCHITECTURE_TOOLS,
  MCP_PROPOSALS_MAX,
  MCP_PROPOSALS_PER_MINUTE,
  MCP_PROPOSALS_SETTLED_DAYS,
  McpTool,
} from '#app/mcp/constants/mcp'
import type User from '#app/users/models/user'
import {
  itemsOf,
  paymentsBatch,
  proposalRow,
  proposalSetup,
} from '#tests/helpers/architecture-proposals'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { json, ON } from '#tests/helpers/model-views'

type Client = TestContext['client']

const OFF = { enabled: false, rollout: 0, rules: [] }
const TOKEN_NAME = 'Claude on the laptop'
const WAITING = "Waiting for the owner's review: nothing changes until the owner accepts it."

async function createToken(client: Client, user: User, abilities: string[]) {
  const response = await client
    .post('/account/api-tokens')
    .headers(json)
    .loginAs(user)
    .json({ name: TOKEN_NAME, abilities, expiresInDays: 30 })
  response.assertStatus(201)
  return (response.body() as CreatedApiTokenOutput).secret
}

function rpc(client: Client, secret: string, method: string, params: unknown = {}) {
  return client
    .post('/mcp')
    .header('accept', 'application/json, text/event-stream')
    .header('authorization', `Bearer ${secret}`)
    .json({ jsonrpc: '2.0', id: 1, method, params })
}

async function toolNames(client: Client, secret: string): Promise<string[]> {
  const response = await rpc(client, secret, 'tools/list')
  response.assertStatus(200)
  return response.body().result.tools.map((tool: { name: string }) => tool.name)
}

async function callTool(client: Client, secret: string, name: McpTool, args: object) {
  const response = await rpc(client, secret, 'tools/call', { name, arguments: args })
  response.assertStatus(200)
  const result = response.body().result as { content: { text: string }[]; isError?: true }
  return { ...result, text: result.content[0]?.text ?? '' }
}

/** An owner with both flags on, a linked architecture (`api`, `stripe`, `orders`) and a write token. */
async function writerSetup(client: Client, email: string) {
  const context = await proposalSetup(client, email)
  const writer = await createToken(client, context.user, ['read', 'write'])
  const propose = (changes: unknown[], extra: object = {}) =>
    callTool(client, writer, McpTool.ProposeArchitectureChange, {
      projectId: context.project.id,
      summary: 'Add the payments module',
      changes,
      ...extra,
    })
  return { ...context, writer, propose }
}

const proposalsOf = (projectId: number) =>
  ArchitectureProposal.query().where('projectId', projectId)

test.group('MCP propose_architecture_change and list_architecture_proposals', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('stores the batch of an agent with its token id and name, and names every operation', async ({
    client,
    assert,
  }) => {
    const { user, project, components, writer, propose } = await writerSetup(
      client,
      'mcp-arch-store@example.com',
    )

    const answer = await propose(paymentsBatch(components.id), {
      branch: 'feat/payments',
      commit: 'a1b2c3d4e5f6',
    })

    assert.isUndefined(answer.isError)
    const body = JSON.parse(answer.text)
    assert.deepEqual(body.kept, [
      { position: 0, op: 'create_element' },
      { position: 1, op: 'create_relation' },
      { position: 2, op: 'add_to_view' },
    ])
    assert.deepEqual(body.dropped, [])
    assert.equal(body.review, WAITING)

    const proposal = await proposalRow(body.proposalId)
    const token = await db
      .from('auth_access_tokens')
      .where('tokenable_id', user.id)
      .where('name', TOKEN_NAME)
      .select('id', 'hash')
      .firstOrFail()
    assert.include(proposal.toJSON(), {
      projectId: project.id,
      origin: 'agent',
      status: 'pending',
      apiTokenId: token.id,
      agentLabel: TOKEN_NAME,
      branch: 'feat/payments',
      commitSha: 'a1b2c3d4e5f6',
    })
    // The token's id and name only: never its value nor its hash.
    const stored = JSON.stringify(proposal.toJSON())
    assert.notInclude(stored, writer)
    assert.notInclude(stored, token.hash)
    assert.lengthOf(await itemsOf(proposal), 3)
  })

  test('a read token sees the list, not the proposal tool; every flag lists both', async ({
    client,
    assert,
  }) => {
    const { user, project, components, writer } = await writerSetup(
      client,
      'mcp-arch-listed@example.com',
    )
    const reader = await createToken(client, user, ['read'])

    const read = await toolNames(client, reader)
    assert.include(read, McpTool.ListArchitectureProposals)
    assert.notInclude(read, McpTool.ProposeArchitectureChange)
    assert.includeMembers(await toolNames(client, writer), [...ARCHITECTURE_TOOLS])

    // Called anyway: the SDK's unknown tool error, and nothing is stored.
    const refused = await callTool(client, reader, McpTool.ProposeArchitectureChange, {
      projectId: project.id,
      summary: 'Add the payments module',
      changes: paymentsBatch(components.id),
    })
    assert.isTrue(refused.isError)
    assert.include(refused.text, 'not found')
    assert.lengthOf(await proposalsOf(project.id), 0)

    // Each flag off hides both (one at a time: a flag's state is the instance's).
    await updateFlag(FeatureFlagKey.ArchitectureAgents, OFF, user)
    for (const tool of ARCHITECTURE_TOOLS) assert.notInclude(await toolNames(client, writer), tool)
    await updateFlag(FeatureFlagKey.ArchitectureAgents, ON, user)
    await updateFlag(FeatureFlagKey.ArchitectureModel, OFF, user)
    for (const tool of ARCHITECTURE_TOOLS) assert.notInclude(await toolNames(client, writer), tool)
    await updateFlag(FeatureFlagKey.ArchitectureModel, ON, user)
    assert.includeMembers(await toolNames(client, writer), [...ARCHITECTURE_TOOLS])
    await updateFlag(FeatureFlagKey.McpServer, OFF, user)
    ;(await rpc(client, writer, 'tools/list')).assertStatus(404)
  })

  test("another account's project is not found, for both tools", async ({ client, assert }) => {
    const mine = await writerSetup(client, 'mcp-arch-foreign@example.com')
    const other = await proposalSetup(client, 'mcp-arch-foreign-other@example.com')

    const proposed = await callTool(client, mine.writer, McpTool.ProposeArchitectureChange, {
      projectId: other.project.id,
      summary: 'Add the payments module',
      changes: paymentsBatch(other.components.id),
    })
    assert.isTrue(proposed.isError)
    assert.equal(proposed.text, 'Project not found')
    assert.lengthOf(await proposalsOf(other.project.id), 0)

    const listed = await callTool(client, mine.writer, McpTool.ListArchitectureProposals, {
      projectId: other.project.id,
    })
    assert.isTrue(listed.isError)
    assert.equal(listed.text, 'Project not found')
  })

  test('a batch the checks refuse is a tool error with its problems, and nothing is stored', async ({
    client,
    assert,
  }) => {
    const { project, propose } = await writerSetup(client, 'mcp-arch-invalid@example.com')

    const unknownEnd = await propose([
      { op: 'create_relation', fromKey: 'api', toKey: 'ghost', label: 'Calls' },
    ])
    assert.isTrue(unknownEnd.isError)
    assert.match(unknownEnd.text, /^The batch was refused and nothing was stored:\n- /)
    assert.include(unknownEnd.text, 'create it in the batch')
    assert.include(unknownEnd.text, 'get_model')

    // The schema of an agent's batch: no link to code.
    const linkCode = await propose([
      { op: 'link_code', key: 'api', codeKeyPattern: 'app:apps/api', match: 'exact' },
    ])
    assert.isTrue(linkCode.isError)
    assert.match(linkCode.text, /^The batch was refused and nothing was stored:\n- /)

    assert.lengthOf(await proposalsOf(project.id), 0)
  })

  test('a value that looks like a secret refuses the batch without repeating it', async ({
    client,
    assert,
  }) => {
    const { project, propose } = await writerSetup(client, 'mcp-arch-secret@example.com')
    const secret = ['ghp', 'Quorvexa0123456789abcdefghijklmnopqrstu'].join('_')

    const inLabel = await propose([
      { op: 'create_element', key: 'worker', kind: 'container', label: `Uses ${secret}` },
    ])
    assert.isTrue(inLabel.isError)
    assert.include(inLabel.text, 'looks like a secret')
    assert.include(inLabel.text, 'changes[0].label')
    assert.notInclude(inLabel.text, secret)

    const inBranch = await propose(
      [{ op: 'create_element', key: 'worker', kind: 'container', label: 'Worker' }],
      { branch: secret },
    )
    assert.isTrue(inBranch.isError)
    assert.include(inBranch.text, 'looks like a secret')
    assert.notInclude(inBranch.text, secret)

    assert.lengthOf(await proposalsOf(project.id), 0)
  })

  test('an operation already pending is left out and named; all left out stores nothing', async ({
    client,
    assert,
  }) => {
    const { project, propose } = await writerSetup(client, 'mcp-arch-pending@example.com')
    const worker = { op: 'create_element', key: 'worker', kind: 'container', label: 'Worker' }
    assert.isUndefined((await propose([worker])).isError)

    const second = await propose([
      worker,
      { op: 'update_element', key: 'api', description: 'The shop API' },
    ])
    assert.isUndefined(second.isError)
    const body = JSON.parse(second.text)
    assert.deepEqual(body.kept, [{ position: 1, op: 'update_element' }])
    assert.lengthOf(body.dropped, 1)
    assert.include(body.dropped[0], {
      position: 0,
      op: 'create_element',
      reason: 'already_pending',
    })
    assert.include(body.dropped[0].why, 'already waits')

    const empty = await propose([worker])
    assert.isTrue(empty.isError)
    assert.include(empty.text, 'Nothing was stored')
    assert.include(empty.text, 'already_pending')
    assert.lengthOf(await proposalsOf(project.id), 2)
  })

  test('get_model and get_element answer the same with a proposal pending', async ({
    client,
    assert,
  }) => {
    const { project, components, writer, propose } = await writerSetup(
      client,
      'mcp-arch-model@example.com',
    )
    const reads = async () => ({
      model: (await callTool(client, writer, McpTool.GetModel, { projectId: project.id })).text,
      api: (
        await callTool(client, writer, McpTool.GetElement, { projectId: project.id, key: 'api' })
      ).text,
    })

    const before = await reads()
    const answer = await propose([
      ...paymentsBatch(components.id),
      { op: 'update_element', key: 'api', label: 'Shop API', technology: 'AdonisJS' },
      { op: 'deprecate_element', key: 'orders' },
    ])
    assert.isUndefined(answer.isError)
    const after = await reads()

    assert.deepEqual(after, before)
    assert.notInclude(after.model, 'payments')
    assert.notInclude(after.api, 'Shop API')
  })

  test('lists what waits and what was settled lately, with each operation status', async ({
    client,
    assert,
  }) => {
    const { user, project, propose, writer } = await writerSetup(
      client,
      'mcp-arch-list@example.com',
    )
    const reader = await createToken(client, user, ['read'])
    const element = (key: string) => ({
      op: 'create_element',
      key,
      kind: 'container',
      label: key.toUpperCase(),
    })
    const idOf = async (answer: { text: string }) => JSON.parse(answer.text).proposalId as number

    const old = await idOf(await propose([element('legacy')]))
    const refused = await idOf(await propose([element('worker'), element('queue')]))
    const waiting = await idOf(await propose([element('cache')]))

    // The owner refuses the first operation of `refused` and the rest settles it.
    const [worker] = await itemsOf({ id: refused })
    ;(
      await client.post(`/proposal-items/${worker.id}/reject`).headers(json).loginAs(user)
    ).assertStatus(200)
    ;(
      await client.post(`/proposals/${refused}/reject-rest`).headers(json).loginAs(user)
    ).assertStatus(200)
    // `old` ended before the window.
    const [legacy] = await itemsOf({ id: old })
    ;(
      await client.post(`/proposal-items/${legacy.id}/reject`).headers(json).loginAs(user)
    ).assertStatus(200)
    await ArchitectureProposal.query()
      .where('id', old)
      .update({
        settledAt: DateTime.now()
          .minus({ days: MCP_PROPOSALS_SETTLED_DAYS + 1 })
          .toJSDate(),
      })

    // `read` is enough.
    const listed = await callTool(client, reader, McpTool.ListArchitectureProposals, {
      projectId: project.id,
    })
    assert.isUndefined(listed.isError)
    const body = JSON.parse(listed.text)
    assert.equal(body.projectId, project.id)
    assert.equal(body.leftOut, 0)
    assert.deepEqual(
      body.proposals.map((proposal: { id: number; status: string }) => [
        proposal.id,
        proposal.status,
      ]),
      [
        [waiting, 'pending'],
        [refused, 'settled'],
      ],
    )
    const settled = body.proposals[1]
    assert.equal(settled.agentLabel, TOKEN_NAME)
    assert.deepEqual(
      settled.operations.map((operation: { position: number; status: string }) => [
        operation.position,
        operation.status,
      ]),
      [
        [0, 'rejected'],
        [1, 'rejected'],
      ],
    )
    assert.equal(
      settled.operations[0].refused,
      'Refused by the owner: sending it again is dropped.',
    )
    assert.deepEqual(settled.operations[0].change, element('worker'))
    assert.include(body.proposals[0].operations[0], { position: 0, status: 'pending' })
    assert.notProperty(body.proposals[0].operations[0], 'refused')
    assert.notInclude(listed.text, writer)
  })

  test("lists an operation without its rationale or evidence, another agent's text", async ({
    client,
    assert,
  }) => {
    const { project, components, writer, propose } = await writerSetup(
      client,
      'mcp-arch-list-texts@example.com',
    )
    assert.isUndefined((await propose(paymentsBatch(components.id))).isError)

    const listed = await callTool(client, writer, McpTool.ListArchitectureProposals, {
      projectId: project.id,
    })
    const [created] = JSON.parse(listed.text).proposals[0].operations
    assert.deepEqual(created.change, {
      op: 'create_element',
      key: 'payments',
      kind: 'component',
      parentKey: 'api',
      label: 'Payments',
    })
    assert.notInclude(listed.text, 'A payments module was added.')
    assert.notInclude(listed.text, 'payments-service.ts')
  })

  test('answers the pending proposals first and counts what it leaves out', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'mcp-arch-list-cap@example.com')
    const reader = await createToken(client, user, ['read'])
    const row = (status: 'pending' | 'settled') =>
      ArchitectureProposal.create({
        projectId: project.id,
        userId: user.id,
        origin: 'agent',
        status,
        summary: `A ${status} proposal`,
        apiTokenId: null,
        agentLabel: 'Agent',
        codeMapId: null,
        baseCodeMapId: null,
        branch: null,
        commitSha: null,
        modelRevision: null,
        settledAt: status === 'settled' ? DateTime.now() : null,
      })
    const pending = await row('pending')
    // Newer than the pending one, and more than the cap.
    for (let i = 0; i < MCP_PROPOSALS_MAX; i++) await row('settled')

    const body = JSON.parse(
      (
        await callTool(client, reader, McpTool.ListArchitectureProposals, {
          projectId: project.id,
        })
      ).text,
    )
    assert.lengthOf(body.proposals, MCP_PROPOSALS_MAX)
    assert.equal(body.leftOut, 1)
    assert.include(body.proposals[0], { id: pending.id, status: 'pending' })
  })

  test('refuses the call past the per-project rate, refused batches counted, storing nothing', async ({
    client,
    assert,
  }) => {
    const { project, propose } = await writerSetup(client, 'mcp-arch-rate@example.com')
    const ghost = [{ op: 'create_relation', fromKey: 'api', toKey: 'ghost', label: 'Calls' }]
    for (let i = 0; i < MCP_PROPOSALS_PER_MINUTE; i++) {
      const refused = await propose(ghost)
      assert.include(refused.text, 'The batch was refused')
    }

    const limited = await propose([
      { op: 'create_element', key: 'worker', kind: 'container', label: 'Worker' },
    ])
    assert.isTrue(limited.isError)
    assert.equal(
      limited.text,
      `At most ${String(MCP_PROPOSALS_PER_MINUTE)} batches a minute for one project: nothing was stored. Wait a minute, then send the batch again.`,
    )
    assert.lengthOf(await proposalsOf(project.id), 0)
  })
})
