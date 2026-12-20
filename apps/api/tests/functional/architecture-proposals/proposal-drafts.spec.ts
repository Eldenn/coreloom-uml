import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import { type CodeMap as CodeMapValue, routeKey, tableKey } from '@coreloom-uml/codemap'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import type { LanguageModel } from '@coreloom-uml/llm'
import { failingModel, MockLanguageModelV4 } from '@coreloom-uml/llm/testing'
import { test } from '@japa/runner'
import ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import { writeDrafts } from '#app/architecture-proposals/services/proposal-drafts'
import type { ProposalDraftsOutput } from '#app/architecture-proposals/validators/architecture-proposals-output'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import LanguageModels from '#app/llm/services/language-models'
import type Project from '#app/projects/models/project'
import type User from '#app/users/models/user'
import { AGENT, itemsOf, propose } from '#tests/helpers/architecture-proposals'
import {
  apiMap,
  codeProposals,
  driftFolder,
  driftService,
  driftSetup,
  FIRST_MAP,
  readyMap,
  runDrift,
} from '#tests/helpers/drift-maps'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { captureLogs } from '#tests/helpers/leaks'
import { saveTestLlmKey, TEST_LLM_KEY } from '#tests/helpers/llm-key'
import { json } from '#tests/helpers/model-views'

/*
 * "Draft the texts" (`POST /proposals/:id/drafts`): the owner's model, swapped for the AI SDK's
 * mock (no test reaches a provider), writes the free texts of a code proposal's pending
 * operations from the map's structure only.
 */

type Client = Parameters<typeof driftSetup>[0]

const PROVIDER = { kind: 'mistral', model: 'mistral-small-latest' } as const
const OFF = { enabled: false, rollout: 0, rules: [] }
/** A word the model writes, never in the map or the model: found only where a draft went. */
const MARK = 'Quorvexa'

/** The first map, then a user-accounts domain serving a route and reading a table. */
function accountsMap(): CodeMapValue {
  const map = apiMap(['orders', 'billing', 'legacy', 'user-accounts'])
  const route = routeKey('GET', '/accounts', 'apps/api')
  const table = tableKey('accounts', 'apps/api')
  map.nodes.push(
    {
      key: route,
      name: 'GET /accounts',
      path: 'apps/api/start/routes.ts',
      line: 3,
      kind: 'route',
      route: { method: 'GET', path: '/accounts' },
    },
    { key: table, name: 'accounts', path: 'apps/api/database/schema.ts', kind: 'table' },
  )
  map.edges.push(
    { from: driftService('user-accounts'), to: route, kind: 'serves', confidence: 'extracted' },
    { from: driftService('user-accounts'), to: table, kind: 'reads', confidence: 'extracted' },
  )
  map.header = { ...map.header, nodeCount: map.nodes.length, edgeCount: map.edges.length }
  return map
}

/** A model that drafts every operation of its prompt by id, and keeps each prompt it read. */
function draftingModel() {
  const prompts: string[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      const prompt = options.prompt
        .flatMap((message) =>
          typeof message.content === 'string'
            ? [message.content]
            : message.content.flatMap((part) => ('text' in part ? [part.text] : [])),
        )
        .join('\n')
      prompts.push(prompt)
      const ids = [...prompt.matchAll(/<operation id="(o\d+)">/g)].map((match) => match[1])
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              operations: ids.map((id) => ({
                id,
                label: `${MARK} accounts`,
                description: `Keeps the ${MARK} accounts.\nServes them.`,
                technology: 'AdonisJS',
              })),
            }),
          },
        ],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 10, text: 10, reasoning: undefined },
        },
        warnings: [],
      }
    },
  })
  return { model, prompts }
}

function useModel(model: LanguageModel) {
  app.container.swap(LanguageModels, () => {
    const fake = new LanguageModels()
    fake.create = () => model
    return fake
  })
}

function draft(client: Client, user: User, proposalId: number) {
  return client
    .post(`/proposals/${proposalId}/drafts`)
    .headers(json)
    .loginAs(user)
    .json({ provider: PROVIDER, locale: 'en' })
}

/** An owner whose drift proposed `user_accounts`: its creation, then its link. */
async function setup(client: Client, email: string) {
  const context = await driftSetup(client, email)
  await saveTestLlmKey(context.user)
  await readyMap(context.project, FIRST_MAP)
  await runDrift((await readyMap(context.project, accountsMap())).id)
  const [proposal] = await codeProposals(context.project)
  if (!proposal) throw new Error('The drift proposed nothing')
  return { ...context, proposal }
}

const changeOf = async (project: Project, op: string) =>
  await ArchitectureProposalItem.query()
    .where('projectId', project.id)
    .where('op', op)
    .firstOrFail()

/** A value as the prompt carries it: a JSON string with no `<`, `>` or line break. */
const S = String.raw`"(?:[^"\\<>\n]|\\.)*"`
const PROMPT_LINE = [
  /^(Modules|Operations):$/,
  /^$/,
  /^<(module|operation) id="[do]\d+">$/,
  /^<\/(module|operation)>$/,
  new RegExp(`^(name|kind|folder|application|key|inside|current label|from|to|label): ${S}$`),
  new RegExp(`^(routes|tables): ${S}(, ${S})*$`),
  /^files: \d+$/,
  /^change: create an? (element|relation)$/,
  /^modules: d\d+(, d\d+)*$/,
  /^write: (label|description|technology)(, (label|description|technology))*$/,
]

test.group('Architecture proposals: Draft the texts', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => {
      app.container.restore(LanguageModels)
      drive.restore()
    }
  })

  test('fills the editable texts of the pending operations, through the edit path', async ({
    client,
    assert,
  }) => {
    const { user, project, proposal } = await setup(client, 'drafts-fill@example.com')
    const created = await changeOf(project, 'create_element')
    const { model, prompts } = draftingModel()
    useModel(model)
    const logs = captureLogs()

    const response = await draft(client, user, proposal.id)
    logs.restore()

    response.assertStatus(200)
    const body = response.body() as ProposalDraftsOutput
    assert.equal(body.drafted, 1)
    assert.equal(body.dropped, 0)
    assert.lengthOf(prompts, 1)
    const after = await ArchitectureProposalItem.findOrFail(created.id)
    assert.deepInclude(after.change, {
      op: 'create_element',
      key: 'user_accounts',
      label: `${MARK} accounts`,
      description: `Keeps the ${MARK} accounts.\nServes them.`,
      technology: 'AdonisJS',
    })
    // The structure, and so the fingerprint, never moves.
    assert.equal(after.fingerprintHash, created.fingerprintHash)
    const answered = body.proposal.items.find((item) => item.id === created.id)
    assert.equal((answered?.change as { label?: string }).label, `${MARK} accounts`)
    // Only the operations that have texts: the link and the deprecation stay as they were.
    for (const item of await itemsOf(proposal)) {
      if (item.op !== 'create_element') assert.notInclude(JSON.stringify(item.change), MARK)
    }
    // Nothing of the prompt or the answer is logged.
    assert.notInclude(logs.lines.join('\n'), MARK)
    assert.notInclude(logs.lines.join('\n'), 'user-accounts')
    assert.equal(body.kept, 0)
  })

  test('never overwrites a text the owner already edited, and says how many it kept', async ({
    client,
    assert,
  }) => {
    const { user, project, proposal } = await setup(client, 'drafts-kept@example.com')
    const created = await changeOf(project, 'create_element')
    ;(
      await client
        .patch(`/proposal-items/${created.id}`)
        .headers(json)
        .loginAs(user)
        .json({ label: 'Customer accounts' })
    ).assertStatus(200)
    // The owner's label: the drift's is no longer kept.
    assert.notProperty(
      (await ArchitectureProposalItem.findOrFail(created.id)).sentTexts ?? {},
      'label',
    )
    const first = draftingModel()
    useModel(first.model)

    const response = await draft(client, user, proposal.id)

    response.assertStatus(200)
    const body = response.body() as ProposalDraftsOutput
    assert.equal(body.drafted, 1)
    assert.equal(body.kept, 1)
    // The owner's label is not even asked for.
    assert.notInclude(first.prompts[0] ?? '', 'write: label')
    assert.include(first.prompts[0] ?? '', 'write: description, technology')
    assert.deepInclude((await ArchitectureProposalItem.findOrFail(created.id)).change, {
      label: 'Customer accounts',
      description: `Keeps the ${MARK} accounts.\nServes them.`,
      technology: 'AdonisJS',
    })

    // A drafted text is the source's, not the owner's: a second click drafts it again, and only
    // the owner's label is kept.
    const { model, prompts } = draftingModel()
    useModel(model)
    const again = await draft(client, user, proposal.id)
    again.assertStatus(200)
    const second = again.body() as ProposalDraftsOutput
    assert.equal(second.drafted, 1)
    assert.equal(second.kept, 1)
    assert.lengthOf(prompts, 1)
    assert.include(prompts[0] ?? '', 'write: description, technology')
    assert.deepInclude((await ArchitectureProposalItem.findOrFail(created.id)).sentTexts ?? {}, {
      description: `Keeps the ${MARK} accounts.\nServes them.`,
      technology: 'AdonisJS',
    })
  })

  test('a draft the edit path refuses counts as dropped', async ({ client, assert }) => {
    const { project } = await setup(client, 'drafts-dropped@example.com')
    const created = await changeOf(project, 'create_element')

    // `link_code` has no free text: `nothing_to_edit`, as a cleaned answer may still meet.
    const link = await changeOf(project, 'link_code')
    const written = await writeDrafts(project, [
      { id: created.id, description: 'Holds the accounts.' },
      { id: link.id, label: 'Not a link text' },
    ])

    assert.deepEqual(written, { drafted: 1, kept: 0, dropped: 1 })
  })

  test('the prompt holds names, paths and kinds of the map only, never a file content', async ({
    client,
    assert,
  }) => {
    const { user, proposal } = await setup(client, 'drafts-prompt@example.com')
    const { model, prompts } = draftingModel()
    useModel(model)

    ;(await draft(client, user, proposal.id)).assertStatus(200)

    const [prompt = ''] = prompts
    for (const line of prompt.split('\n').slice(prompt.split('\n').indexOf('Modules:'))) {
      assert.isTrue(
        PROMPT_LINE.some((pattern) => pattern.test(line)),
        `unexpected prompt line: ${line}`,
      )
    }
    assert.include(prompt, 'name: "user-accounts"')
    assert.include(prompt, `folder: "${driftFolder('user-accounts')}"`)
    assert.include(prompt, 'kind: "domain"')
    assert.include(prompt, 'routes: "GET /accounts"')
    assert.include(prompt, 'tables: "accounts"')
    assert.include(prompt, 'files: 1')
    assert.include(prompt, 'key: "user_accounts"')
    assert.notInclude(prompt, 'service.ts')
    assert.notInclude(prompt, 'legacy')
  })

  test("refuses an agent's proposal (O6) and one with no pending operation, calling no model", async ({
    client,
    assert,
  }) => {
    const { user, project, proposal } = await setup(client, 'drafts-refused@example.com')
    const { model, prompts } = draftingModel()
    useModel(model)
    const agent = await propose(
      project,
      [
        {
          op: 'create_element',
          key: 'search',
          kind: 'component',
          parentKey: 'api',
          label: 'Search',
        },
      ],
      AGENT,
    )

    const refusedAgent = await draft(client, user, agent.proposal.id)
    refusedAgent.assertStatus(409)
    assert.equal(refusedAgent.body().error.code, 'not_code')

    ;(
      await client.post(`/proposals/${proposal.id}/reject-rest`).headers(json).loginAs(user)
    ).assertStatus(200)
    const settled = await draft(client, user, proposal.id)
    settled.assertStatus(409)
    assert.equal(settled.body().error.code, 'not_pending')
    assert.lengthOf(prompts, 0)
  })

  test('a provider failure answers 502 with its reason and writes nothing', async ({
    client,
    assert,
  }) => {
    const { user, project, proposal } = await setup(client, 'drafts-failure@example.com')
    const before = await changeOf(project, 'create_element')
    useModel(failingModel(new Error(`boom ${TEST_LLM_KEY}`)))
    const logs = captureLogs()

    const response = await draft(client, user, proposal.id)
    logs.restore()

    response.assertStatus(502)
    assert.isString(response.body().reason)
    assert.notInclude(JSON.stringify(response.body()), TEST_LLM_KEY)
    assert.notInclude(logs.lines.join('\n'), TEST_LLM_KEY)
    assert.deepEqual((await changeOf(project, 'create_element')).change, before.change)
  })

  test('404 while code-maps is off or for a proposal of another account; 401 to a token', async ({
    client,
  }) => {
    const { user, proposal, secret } = await setup(client, 'drafts-access@example.com')
    const other = await driftSetup(client, 'drafts-other@example.com')
    useModel(draftingModel().model)

    ;(await draft(client, other.user, proposal.id)).assertStatus(404)
    ;(
      await client
        .post(`/proposals/${proposal.id}/drafts`)
        .headers({ ...json, authorization: `Bearer ${secret}` })
        .json({ provider: PROVIDER })
    ).assertStatus(401)
    await updateFlag(FeatureFlagKey.CodeMaps, OFF, user)
    ;(await draft(client, user, proposal.id)).assertStatus(404)
  })
})
