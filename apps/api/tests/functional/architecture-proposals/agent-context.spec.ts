import { PROPOSE_ARCHITECTURE_RULE } from '@coreloom-uml/catalog'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import AgentConfigGeneration from '#app/agent-configs/models/agent-config-generation'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { createElement } from '#app/model/services/model-writes'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { json, ON } from '#tests/helpers/model-views'

type Client = TestContext['client']
type File = { path: string; content: string }
type Generation = { files: File[]; project: Record<string, unknown> }

const OFF = { ...ON, enabled: false }
const RULE_LINE = `- ${PROPOSE_ARCHITECTURE_RULE}\n`

/**
 * An owner with the model and the tools on (and the agents' flag when `agents`), a project with
 * a system in its model, and conventions that hold the built-in Coreloom UML tool unless `tool`
 * is false.
 */
async function setup(client: Client, { agents = true, tool = true } = {}) {
  const user = await User.create({
    email: `proposal-context-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  await updateFlag(FeatureFlagKey.ArchitectureModel, ON, user)
  await updateFlag(FeatureFlagKey.AgentTools, ON, user)
  await updateFlag(FeatureFlagKey.ArchitectureAgents, agents ? ON : OFF, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  const shop = await createElement(project, { key: 'shop', kind: 'system', label: 'Shop' })
  if (!shop.ok) throw new Error('model write refused')
  const created = await client
    .post('/agent-configs')
    .headers(json)
    .loginAs(user)
    .json({ name: 'Shop conventions', projectId: project.id, targets: ['claude-code'] })
  created.assertStatus(201)
  const configId = created.body().config.id as number
  if (tool) {
    const attached = await client
      .post(`/agent-configs/${configId}/tools`)
      .headers(json)
      .loginAs(user)
      .json({ builtin: 'coreloom-uml' })
    attached.assertStatus(201)
  }
  return { user, configId }
}

async function generate(client: Client, user: User, configId: number): Promise<Generation> {
  const generated = await client
    .post(`/agent-configs/${configId}/generations`)
    .headers(json)
    .loginAs(user)
  generated.assertStatus(201)
  // The answer holds the files; the inputs are read from the generation stored.
  const stored = await AgentConfigGeneration.query()
    .where('agentConfigId', configId)
    .orderBy('id', 'desc')
    .firstOrFail()
  return {
    files: generated.body().generations[0].files as File[],
    project: stored.inputs.project as Record<string, unknown>,
  }
}

const agentsMd = (generation: Generation) =>
  generation.files.find((file) => file.path === 'AGENTS.md')?.content ?? ''
const otherFiles = (generation: Generation) =>
  generation.files.filter((file) => file.path !== 'AGENTS.md')

test.group('Architecture proposals - agent conventions', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('tells agents when to propose, with both flags on and the built-in tool attached', async ({
    client,
    assert,
  }) => {
    const { user, configId } = await setup(client)

    const generation = await generate(client, user, configId)

    assert.isTrue(generation.project.architectureAgents)
    assert.include(
      agentsMd(generation),
      `## Architecture\n\n- Systems of the architecture model, by the key its views use: **Shop** (\`shop\`).\n${RULE_LINE}`,
    )
  })

  test('sets the key but renders no rule without the built-in tool', async ({ client, assert }) => {
    const { user, configId } = await setup(client, { tool: false })

    const generation = await generate(client, user, configId)

    assert.isTrue(generation.project.architectureAgents)
    assert.notInclude(agentsMd(generation), 'propose_architecture_change')
  })

  test('leaves the key out while a flag is off: the same inputs and bytes', async ({
    client,
    assert,
  }) => {
    // The flags' states are the instance's: each step turns one on or off for everyone.
    const { user, configId } = await setup(client, { agents: false })
    const off = await generate(client, user, configId)
    // A set, not a sequence: `inputs` is `jsonb`, which stores keys in its own order.
    assert.sameMembers(Object.keys(off.project), [
      'id',
      'name',
      'description',
      'architectures',
      'model',
    ])
    assert.notInclude(agentsMd(off), 'propose_architecture_change')

    // The agents' flag alone is not enough: the model's must be on too.
    await updateFlag(FeatureFlagKey.ArchitectureAgents, ON, user)
    await updateFlag(FeatureFlagKey.ArchitectureModel, OFF, user)
    const modelOff = await generate(client, user, configId)
    assert.notProperty(modelOff.project, 'architectureAgents')
    assert.notInclude(agentsMd(modelOff), 'propose_architecture_change')

    // Once both are on, the rule is the only difference, in the inputs and in the files.
    await updateFlag(FeatureFlagKey.ArchitectureModel, ON, user)
    const on = await generate(client, user, configId)
    assert.deepEqual(on.project, { ...off.project, architectureAgents: true })
    assert.include(agentsMd(on), RULE_LINE)
    assert.equal(agentsMd(on).replace(RULE_LINE, ''), agentsMd(off))
    assert.deepEqual(otherFiles(on), otherFiles(off))
  })
})
