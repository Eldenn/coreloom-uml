import { readFileSync } from 'node:fs'
import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { DateTime } from 'luxon'
import type { CreatedApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'
import { CodeGraphFailure } from '#app/code-graphs/constants/code-graph'
import CodeMap from '#app/code-maps/models/code-map'
import type { CodeMapOutput } from '#app/code-maps/validators/code-maps-output'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { MCP_REQUIREMENT_PATHS_MAX, McpTool } from '#app/mcp/constants/mcp'
import Project from '#app/projects/models/project'
import RequirementCodeLink from '#app/requirement-verdicts/models/requirement-code-link'
import RequirementVerdict from '#app/requirement-verdicts/models/requirement-verdict'
import { type LinkNode, readLinkableMap } from '#app/requirement-verdicts/services/linkable-nodes'
import type {
  RequirementStatusOutput,
  RequirementsForPathsOutput,
} from '#app/requirement-verdicts/validators/requirement-status-output'
import Requirement from '#app/requirements/models/requirement'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 100, rules: [] }
const COMMITTED_MAP = readFileSync(
  app.makePath('../../packages/codemap/fixtures/coreloom-uml-map.json.gz'),
)

type Flags = { verdicts?: boolean; codeGraph?: boolean }

/** An account with the MCP server, code maps and requirements on, a `read` token and a project. */
async function setup(client: Client, flags: Flags = {}) {
  const user = await User.create({
    email: `mcp-requirements-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  await updateFlag(FeatureFlagKey.McpServer, ON, user)
  await updateFlag(FeatureFlagKey.CodeMaps, ON, user)
  await updateFlag(FeatureFlagKey.DesignRecords, ON, user)
  await updateFlag(FeatureFlagKey.RequirementVerdicts, flags.verdicts === false ? OFF : ON, user)
  await updateFlag(FeatureFlagKey.CodeGraph, flags.codeGraph ? ON : OFF, user)
  const token = await client
    .post('/account/api-tokens')
    .headers(json)
    .loginAs(user)
    .json({ name: 'Agent', abilities: ['read'], expiresInDays: 30 })
  token.assertStatus(201)
  const project = await Project.create({ userId: user.id, name: 'Coreloom', description: null })
  return { user, secret: (token.body() as CreatedApiTokenOutput).secret, project }
}

async function uploadMap(client: Client, user: User, projectId: number) {
  const response = await client
    .post(`/projects/${projectId}/code-maps`)
    .headers(json)
    .loginAs(user)
    .file('file', COMMITTED_MAP, { filename: 'map.json.gz' })
  response.assertStatus(201)
  return (response.body() as { codeMap: CodeMapOutput }).codeMap
}

/** The linkable nodes of a map, as the links' list resolves them. */
async function nodesOf(codeMapId: number): Promise<ReadonlyMap<string, LinkNode>> {
  const read = await readLinkableMap(await CodeMap.findOrFail(codeMapId))
  if (read === 'no_graph') throw new Error('the committed map gives no graph')
  return read.nodes
}

function pick(nodes: ReadonlyMap<string, LinkNode>, kinds: string[]) {
  for (const [key, node] of nodes) {
    if (kinds.includes(node.kind) && node.path) return { key, path: node.path, kind: node.kind }
  }
  throw new Error(`the committed map holds no ${kinds.join(' or ')} with a path`)
}

function requirement(project: Project, statement: string) {
  return Requirement.create({
    projectId: project.id,
    userId: project.userId,
    category: 'functional',
    priority: 'must',
    statement,
    measure: null,
  })
}

function link(
  requirementId: number,
  project: Project,
  codeKey: string,
  fields: Partial<RequirementCodeLink> = {},
) {
  return RequirementCodeLink.create({
    projectId: project.id,
    userId: project.userId,
    requirementId,
    codeKey,
    state: 'confirmed',
    orphanedAt: null,
    proposedCommit: null,
    origin: 'owner',
    providerKind: null,
    providerModel: null,
    ...fields,
  })
}

async function mcp(client: Client, secret: string, method: string, params: object = {}) {
  const response = await client
    .post('/mcp')
    .header('accept', 'application/json, text/event-stream')
    .header('authorization', `Bearer ${secret}`)
    .json({ jsonrpc: '2.0', id: 1, method, params })
  response.assertStatus(200)
  return response.body()
}

async function toolNames(client: Client, secret: string): Promise<string[]> {
  const body = await mcp(client, secret, 'tools/list')
  return (body.result.tools as { name: string }[]).map((tool) => tool.name)
}

async function callTool(client: Client, secret: string, name: McpTool, args: object) {
  const body = await mcp(client, secret, 'tools/call', { name, arguments: args })
  return body.result as { content: { type: string; text: string }[]; isError?: true }
}

const parsed = <T>(result: { content: { text: string }[] }) =>
  JSON.parse(result.content[0]?.text ?? '') as T

test.group('MCP server - requirement status', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })

  test('lists the requirement tools only while requirement-verdicts is on', async ({
    client,
    assert,
  }) => {
    const on = await setup(client)
    const listed = await toolNames(client, on.secret)
    // Flags are the instance's: turned off, they are off for every account.
    await updateFlag(FeatureFlagKey.RequirementVerdicts, OFF, on.user)
    const off = on
    const unlisted = await toolNames(client, off.secret)

    assert.includeMembers(listed, [McpTool.ListRequirementStatus, McpTool.RequirementsForPaths])
    assert.notIncludeMembers(unlisted, [
      McpTool.ListRequirementStatus,
      McpTool.RequirementsForPaths,
    ])
    const call = await mcp(client, off.secret, 'tools/call', {
      name: McpTool.ListRequirementStatus,
      arguments: { projectId: off.project.id },
    })
    assert.isTrue(call.error !== undefined || call.result?.isError === true)
  })

  test('answers the stored verdicts of the caller’s project only', async ({ client, assert }) => {
    const { user, secret, project } = await setup(client)
    const other = await setup(client)
    const held = await requirement(project, 'An owner uploads code maps.')
    await RequirementVerdict.create({
      projectId: project.id,
      userId: user.id,
      requirementId: held.id,
      reviewId: null,
      codeMapId: null,
      repositoryUrl: 'https://github.com/acme/shop',
      commit: 'abcdef1',
      verdict: 'not_met',
      comment: 'Nothing checks the owner.',
      missing: ['an ownership check'],
      evidence: [],
      readNodes: [],
      providerKind: 'mistral',
      providerModel: 'mistral-small-latest',
      resolution: 'open',
      staleAt: DateTime.now(),
    })

    const mine = await callTool(client, secret, McpTool.ListRequirementStatus, {
      projectId: project.id,
    })
    const theirs = await callTool(client, secret, McpTool.ListRequirementStatus, {
      projectId: other.project.id,
    })
    const theirPaths = await callTool(client, secret, McpTool.RequirementsForPaths, {
      projectId: other.project.id,
      paths: ['apps/api'],
    })

    assert.isUndefined(mine.isError)
    const body = parsed<RequirementStatusOutput>(mine)
    assert.lengthOf(body.requirements, 1)
    assert.deepInclude(body.requirements[0]?.verdict, {
      verdict: 'not_met',
      stale: true,
      commit: 'abcdef1',
    })
    assert.equal(body.counts.verdicts.not_met, 1)
    for (const result of [theirs, theirPaths]) {
      assert.isTrue(result.isError)
      assert.equal(result.content[0]?.text, 'Project not found')
    }
  })

  test('finds the requirements linked under a file or a folder, confirmed links only', async ({
    client,
    assert,
  }) => {
    const { user, secret, project } = await setup(client)
    const codeMap = await uploadMap(client, user, project.id)
    const nodes = await nodesOf(codeMap.id)
    const file = pick(nodes, ['validator'])
    const module = pick(nodes, ['domain', 'module'])
    const onFile = await requirement(project, 'Inputs are checked.')
    const onModule = await requirement(project, 'Projects belong to their owner.')
    const proposed = await requirement(project, 'Only proposed.')
    const orphaned = await requirement(project, 'Gone from the map.')
    await link(onFile.id, project, file.key)
    await link(onModule.id, project, module.key)
    await link(proposed.id, project, file.key, { state: 'proposed', origin: 'model' })
    await link(orphaned.id, project, file.key, { orphanedAt: DateTime.now() })

    const ids = async (paths: string[]) => {
      const result = await callTool(client, secret, McpTool.RequirementsForPaths, {
        projectId: project.id,
        paths,
      })
      assert.isUndefined(result.isError)
      const body = parsed<RequirementsForPathsOutput>(result)
      assert.equal(body.codeMapId, codeMap.id)
      return body
    }

    const exact = await ids([file.path])
    const byFile = exact.requirements.find((item) => item.id === onFile.id)
    assert.deepEqual(byFile?.nodes, [
      {
        codeKey: file.key,
        kind: 'validator',
        name: nodes.get(file.key)?.name ?? '',
        path: file.path,
      },
    ])
    assert.isNull(byFile?.verdict)
    assert.notIncludeMembers(
      exact.requirements.map((item) => item.id),
      [proposed.id, orphaned.id],
    )
    const folder = file.path.slice(0, file.path.lastIndexOf('/') + 1)
    assert.include(
      (await ids([folder])).requirements.map((item) => item.id),
      onFile.id,
    )
    // A module's folder holds a file asked for, even one the map does not know yet.
    assert.include(
      (await ids([`${module.path}/brand-new-file.ts`])).requirements.map((item) => item.id),
      onModule.id,
    )
    assert.deepEqual((await ids(['nowhere/at-all.ts'])).requirements, [])
  })

  test('answers an empty list with no confirmed link, without reading any map', async ({
    client,
    assert,
  }) => {
    const { secret, project } = await setup(client)
    const held = await requirement(project, 'Only proposed.')
    await link(held.id, project, 'src/a.ts#a', { state: 'proposed', origin: 'model' })

    // No ready map at all: still an empty answer, since no confirmed link could point anywhere.
    const result = await callTool(client, secret, McpTool.RequirementsForPaths, {
      projectId: project.id,
      paths: ['src'],
    })

    assert.isUndefined(result.isError)
    assert.deepEqual(parsed<RequirementsForPathsOutput>(result), {
      project: { id: project.id },
      codeMapId: null,
      requirements: [],
    })
  })

  test('says the paths could not be resolved when there is no map or its graph fails', async ({
    client,
    assert,
  }) => {
    const { user, secret, project } = await setup(client)
    const held = await requirement(project, 'Inputs are checked.')
    await link(held.id, project, 'src/a.ts#a')
    const call = () =>
      callTool(client, secret, McpTool.RequirementsForPaths, {
        projectId: project.id,
        paths: ['src'],
      })

    const noMap = await call()
    assert.isTrue(noMap.isError)
    assert.include(noMap.content[0]?.text, 'No code map is ready')

    const codeMap = await uploadMap(client, user, project.id)
    // The new map marks the link above orphaned (its node is not in it): link again after it.
    await link((await requirement(project, 'Owners only.')).id, project, 'src/b.ts#b')
    await CodeMap.query()
      .where('id', codeMap.id)
      .update({ graphFailure: CodeGraphFailure.TooLarge })
    const noGraph = await call()
    assert.isTrue(noGraph.isError)
    assert.equal(noGraph.content[0]?.text, 'The code graph of the newest map could not be built.')
  })

  test('refuses paths out of the repository and more paths than it takes', async ({
    client,
    assert,
  }) => {
    const { secret, project } = await setup(client)
    const tooMany = Array.from(
      { length: MCP_REQUIREMENT_PATHS_MAX + 1 },
      (_, index) => `src/${String(index)}.ts`,
    )

    for (const paths of [['../etc/passwd'], ['/etc/passwd'], [], tooMany]) {
      const body = await mcp(client, secret, 'tools/call', {
        name: McpTool.RequirementsForPaths,
        arguments: { projectId: project.id, paths },
      })
      assert.isTrue(body.error !== undefined || body.result?.isError === true)
    }
  })

  test('lists the processes by module only while the code graph is on', async ({
    client,
    assert,
  }) => {
    const off = await setup(client)
    assert.notInclude(await toolNames(client, off.secret), McpTool.ListProcesses)

    const { user, secret, project } = await setup(client, { codeGraph: true })
    assert.include(await toolNames(client, secret), McpTool.ListProcesses)
    const noMap = await callTool(client, secret, McpTool.ListProcesses, { projectId: project.id })
    assert.isTrue(noMap.isError)
    assert.include(noMap.content[0]?.text, 'No code map is ready')

    const codeMap = await uploadMap(client, user, project.id)
    type Processes = {
      codeMapId: number
      modules: { key: string | null; processes: { key: string; name: string }[] }[]
      leftOut: number
    }
    const all = parsed<Processes>(
      await callTool(client, secret, McpTool.ListProcesses, { projectId: project.id }),
    )
    assert.equal(all.codeMapId, codeMap.id)
    assert.isNotEmpty(all.modules)
    const module = all.modules.find((entry) => entry.key !== null)
    assert.exists(module)
    const one = parsed<Processes>(
      await callTool(client, secret, McpTool.ListProcesses, {
        projectId: project.id,
        module: module?.key,
      }),
    )
    assert.deepEqual(
      one.modules.map((entry) => entry.key),
      [module?.key ?? null],
    )
    const theirs = await callTool(
      client,
      (await setup(client, { codeGraph: true })).secret,
      McpTool.ListProcesses,
      {
        projectId: project.id,
      },
    )
    assert.equal(theirs.content[0]?.text, 'Project not found')
  })
})
