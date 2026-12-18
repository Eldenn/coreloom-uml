import { MARKER_PREFIX, TEAM_LIMITS } from '@coreloom-uml/catalog'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import AgentConfig from '#app/agent-configs/models/agent-config'
import type AgentConfigTeam from '#app/agent-configs/models/agent-config-team'
import { createRole } from '#app/agent-configs/services/agent-roles'
import { teamsOf } from '#app/agent-configs/services/agent-teams'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

type Client = TestContext['client']

const json = { accept: 'application/json' }
const ON = { enabled: true, rollout: 100, rules: [] }
const OFF = { enabled: false, rollout: 0, rules: [] }
const AGENTS = ['ceo', 'architect', 'backend', 'frontend', 'sre', 'dba']
const DEV = {
  name: 'Development',
  purpose: 'Builds and tests the product.',
  mode: 'parallel',
  lead: 'architect',
  members: ['backend', 'frontend'],
}
const OPS = { ...DEV, name: 'Opérations', mode: 'together', lead: 'sre', members: ['dba'] }

async function setup({ teams = true, roles = true, agents = AGENTS } = {}) {
  const user = await User.create({
    email: `agent-teams-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  if (teams) await updateFlag(FeatureFlagKey.AgentTeams, ON, user)
  if (roles) await updateFlag(FeatureFlagKey.AgentRoles, ON, user)
  const config = await AgentConfig.create({
    userId: user.id,
    name: 'Storefront',
    targets: ['claude-code'],
    revision: 1,
  })
  for (const slug of agents) {
    const outcome = await createRole(config.id, user, {
      slug,
      name: slug,
      description: `Does ${slug}.`,
      mission: 'Work.',
      rights: ['read'],
    })
    if (!('role' in outcome)) throw new Error(`Could not create ${slug}`)
  }
  return { user, config }
}

const call = (
  client: Client,
  user: User,
  method: 'post' | 'patch' | 'put' | 'delete',
  path: string,
  body: object = {},
) => client[method](`/agent-configs/${path}`).headers(json).loginAs(user).json(body)
const fresh = (config: AgentConfig) => AgentConfig.findOrFail(config.id)
const stored = async (config: AgentConfig) =>
  (await teamsOf(config)).map(({ team }) => [team.slug, team.lead, ...team.members])

test.group('Agent configs - teams', (group) => {
  group.each.setup(withDefaultFlags)

  test('creates, changes and deletes a team', async ({ client, assert }) => {
    const { user, config } = await setup()
    const { revision } = await fresh(config)

    const created = await call(client, user, 'post', `${config.id}/teams`, DEV)
    created.assertStatus(201)
    created.assertBodyContains({ team: { ...DEV, slug: 'development', complete: true } })
    assert.equal((await fresh(config)).revision, revision + 1)

    const path = `${config.id}/teams/${created.body().team.id}`
    const changed = await call(client, user, 'patch', path, { name: 'Product' })
    changed.assertStatus(200)
    changed.assertBodyContains({ team: { ...DEV, slug: 'development', name: 'Product' } })
    assert.equal((await fresh(config)).revision, revision + 2)

    ;(await call(client, user, 'delete', path)).assertStatus(204)
    assert.deepEqual(await stored(config), [])
    assert.equal((await fresh(config)).revision, revision + 3)
    await config.load('roles')
    assert.isTrue(config.roles.every((role) => role.teamId === null))
  })

  test('two teams of one name get two slugs', async ({ client, assert }) => {
    const { user, config } = await setup()
    await call(client, user, 'post', `${config.id}/teams`, OPS)
    await call(client, user, 'post', `${config.id}/teams`, { ...DEV, name: OPS.name })
    assert.deepEqual(
      (await stored(config)).map(([slug]) => slug),
      ['operations', 'operations-2'],
    )
  })

  test('a member moves from its former team', async ({ client, assert }) => {
    const { user, config } = await setup()
    await call(client, user, 'post', `${config.id}/teams`, DEV)
    const response = await call(client, user, 'post', `${config.id}/teams`, {
      ...OPS,
      members: ['dba', 'backend'],
    })
    response.assertStatus(201)
    assert.deepEqual(await stored(config), [
      ['development', 'architect', 'frontend'],
      ['operations', 'sre', 'backend', 'dba'],
    ])
  })

  test('a replaced lead leaves the team, and a member may become its lead', async ({
    client,
    assert,
  }) => {
    const { user, config } = await setup()
    const { team } = (await call(client, user, 'post', `${config.id}/teams`, DEV)).body()
    const response = await call(client, user, 'patch', `${config.id}/teams/${team.id}`, {
      lead: 'backend',
      members: ['frontend'],
    })
    response.assertStatus(200)
    assert.deepEqual(await stored(config), [['development', 'backend', 'frontend']])
    // Free again.
    const ops = { ...OPS, members: ['architect'] }
    ;(await call(client, user, 'post', `${config.id}/teams`, ops)).assertStatus(201)
  })

  test('the same members in another order change nothing', async ({ client, assert }) => {
    const { user, config } = await setup()
    const { team } = (await call(client, user, 'post', `${config.id}/teams`, DEV)).body()
    const { revision } = await fresh(config)
    const response = await call(client, user, 'patch', `${config.id}/teams/${team.id}`, {
      members: ['frontend', 'backend'],
    })
    response.assertStatus(200)
    assert.equal((await fresh(config)).revision, revision)
  })

  test('refuses what does not hold together, and writes nothing', async ({ client, assert }) => {
    const { user, config } = await setup()
    await call(client, user, 'post', `${config.id}/teams`, OPS)
    ;(await call(client, user, 'put', `${config.id}/head`, { role: 'ceo' })).assertStatus(200)
    const before = await stored(config)
    const { revision } = await fresh(config)

    for (const change of [
      { members: ['ghost'] },
      { members: ['sre'] },
      { members: ['ceo'] },
      { lead: 'ceo' },
      { lead: 'sre' },
      { members: ['architect'] },
      { members: [] },
      { members: ['backend', 'backend'] },
      { purpose: `x ${MARKER_PREFIX}` },
      { purpose: 'Two\nlines' },
      { mode: 'chaos' },
    ]) {
      const response = await call(client, user, 'post', `${config.id}/teams`, { ...DEV, ...change })
      response.assertStatus(422)
    }
    assert.deepEqual(await stored(config), before)
    assert.equal((await fresh(config)).revision, revision)
  })

  test('refuses an 11th team', async ({ client }) => {
    const { user, config } = await setup()
    await config.related('teams').createMany(
      Array.from(
        { length: TEAM_LIMITS.perConfig },
        (_, index): Partial<AgentConfigTeam> => ({
          slug: `t-${index}`,
          name: 'T',
          purpose: 'T',
          mode: 'parallel',
        }),
      ),
    )
    ;(await call(client, user, 'post', `${config.id}/teams`, DEV)).assertStatus(422)
  })

  test('the main session takes the role of an agent of no team', async ({ client, assert }) => {
    const { user, config } = await setup()
    await call(client, user, 'post', `${config.id}/teams`, DEV)
    const { revision } = await fresh(config)
    const head = (role: string | null) => call(client, user, 'put', `${config.id}/head`, { role })

    const response = await head('ceo')
    response.assertStatus(200)
    response.assertBodyContains({ head: 'ceo' })
    await head('ceo')
    assert.equal((await fresh(config)).revision, revision + 1)
    ;(await head('backend')).assertStatus(422)
    ;(await head('ghost')).assertStatus(422)
    ;(await call(client, user, 'put', `${config.id}/head`, {})).assertStatus(422)
    ;(await head(null)).assertBodyContains({ head: null })
    assert.isNull((await fresh(config)).headRoleId)
  })

  test('answer 404 for what is not the caller’s, and while either flag is off', async ({
    client,
  }) => {
    const { user, config } = await setup()
    const { team } = (await call(client, user, 'post', `${config.id}/teams`, DEV)).body()
    const other = await setup({ agents: [] })
    const all = (caller: User, configId: number) => [
      call(client, caller, 'post', `${configId}/teams`, DEV),
      call(client, caller, 'patch', `${configId}/teams/${team.id}`, { name: 'X' }),
      call(client, caller, 'delete', `${configId}/teams/${team.id}`),
      call(client, caller, 'put', `${configId}/head`, { role: null }),
    ]
    for (const request of all(other.user, config.id)) (await request).assertStatus(404)
    // Its own configuration, another's team.
    const [, patched, deleted] = all(other.user, other.config.id)
    ;(await patched).assertStatus(404)
    ;(await deleted).assertStatus(404)

    await updateFlag(FeatureFlagKey.AgentTeams, OFF, user)
    for (const request of all(user, config.id)) (await request).assertStatus(404)
    await updateFlag(FeatureFlagKey.AgentTeams, ON, user)
    await updateFlag(FeatureFlagKey.AgentRoles, OFF, user)
    for (const request of all(user, config.id)) (await request).assertStatus(404)
  })
})

test.group('Agent configs - teams read and generated', (group) => {
  group.each.setup(withDefaultFlags)

  /** A configuration whose one workflow gives its step to a team, the CEO being the head. */
  async function organised(client: Client) {
    const { user, config } = await setup()
    await updateFlag(FeatureFlagKey.AgentWorkflows, ON, user)
    const { team } = (await call(client, user, 'post', `${config.id}/teams`, DEV)).body()
    await call(client, user, 'put', `${config.id}/head`, { role: 'ceo' })
    const position = { x: 0, y: 0 }
    const response = await call(client, user, 'post', `${config.id}/workflows`, {
      slug: 'feature',
      name: 'Feature',
      description: 'Use for a feature.',
      graph: {
        nodes: [
          { id: 'start', kind: 'start', name: 'Start', position, trigger: 'A ticket.', tool: null },
          {
            id: 'build',
            kind: 'step',
            name: 'Build',
            position,
            instruction: 'Build it.',
            role: null,
            team: 'development',
            tools: [],
          },
          { id: 'end', kind: 'end', name: 'End', position, outcome: 'Done.' },
        ],
        edges: [
          { id: '1', source: 'start', output: 'next', target: 'build' },
          { id: '2', source: 'build', output: 'next', target: 'end' },
        ],
        notes: [],
        groups: [],
      },
    })
    response.assertStatus(201)
    response.assertBodyContains({ workflow: { problems: [], missing: [] } })
    return { user, config, team }
  }
  const detail = async (client: Client, user: User, config: AgentConfig) => {
    const response = await client.get(`/agent-configs/${config.id}`).headers(json).loginAs(user)
    response.assertStatus(200)
    return response.body()
  }
  const generate = async (client: Client, user: User, config: AgentConfig) => {
    const response = await call(client, user, 'post', `${config.id}/generations`)
    response.assertStatus(201)
    const files: { path: string; content: string }[] = response.body().generations[0].files
    return (path: string) => files.find((file) => file.path === path)?.content ?? ''
  }
  const SKILL = '.claude/skills/workflow-feature/SKILL.md'

  test('the detail answers the teams and the head, the files say how they work', async ({
    client,
    assert,
  }) => {
    const { user, config } = await organised(client)
    const { config: body } = await detail(client, user, config)
    assert.containsSubset(body.teams, [{ ...DEV, slug: 'development', complete: true }])
    assert.equal(body.head, 'ceo')

    const file = await generate(client, user, config)
    assert.include(file('AGENTS.md'), '## Teams')
    assert.include(file('AGENTS.md'), 'Read `.claude/agents/ceo.md` first')
    assert.include(file('.claude/agents/architect.md'), 'You lead the team **Development**')
    assert.include(file('.claude/agents/backend.md'), 'led by `architect`')
    assert.include(file(SKILL), 'Team: **Development**')
    assert.isFalse((await detail(client, user, config)).impacts[0].impact.stale)
  })

  test('deleting the lead leaves the team incomplete and out of the files', async ({
    client,
    assert,
  }) => {
    const { user, config } = await organised(client)
    await generate(client, user, config)
    await config.load('roles')
    const lead = config.roles.find((role) => role.slug === 'architect')
    ;(await call(client, user, 'delete', `${config.id}/roles/${lead?.id}`)).assertStatus(204)

    const { config: body, impacts } = await detail(client, user, config)
    assert.containsSubset(body.teams, [
      { lead: null, members: ['backend', 'frontend'], complete: false },
    ])
    assert.deepEqual(body.workflows[0].missing, [
      { nodeId: 'build', kind: 'team', slug: 'development' },
    ])
    assert.isTrue(impacts[0].impact.stale)
    const file = await generate(client, user, config)
    assert.notInclude(file('AGENTS.md'), '**Development**')
    assert.notInclude(file('.claude/agents/backend.md'), '## Team')
    assert.notInclude(file(SKILL), 'Team:')
  })

  test('renaming an agent keeps it in its team', async ({ client, assert }) => {
    const { user, config } = await organised(client)
    await config.load('roles')
    const member = config.roles.find((role) => role.slug === 'backend')
    await call(client, user, 'patch', `${config.id}/roles/${member?.id}`, { slug: 'server' })
    const { config: body } = await detail(client, user, config)
    assert.deepEqual(body.teams[0].members, ['server', 'frontend'])
  })

  test('a configuration without teams keeps its inputs as they were', async ({
    client,
    assert,
  }) => {
    const { user, config } = await setup()
    await generate(client, user, config)
    const { inputs } = await config.related('generations').query().firstOrFail()
    assert.notProperty(inputs, 'teams')
    assert.notProperty(inputs, 'head')
    const { config: body, impacts } = await detail(client, user, config)
    assert.deepEqual([body.teams, body.head], [[], null])
    assert.isFalse(impacts[0].impact.stale)
  })

  test('the flag turned off hides what is stored', async ({ client, assert }) => {
    const { user, config } = await organised(client)
    await updateFlag(FeatureFlagKey.AgentTeams, OFF, user)
    const { config: body } = await detail(client, user, config)
    assert.deepEqual([body.teams, body.head], [[], null])
    assert.lengthOf(body.workflows[0].missing, 1)
    const file = await generate(client, user, config)
    assert.notInclude(file('AGENTS.md'), '## Teams')
    assert.notInclude(file(SKILL), 'Team:')

    await updateFlag(FeatureFlagKey.AgentTeams, ON, user)
    assert.equal((await detail(client, user, config)).config.head, 'ceo')
  })
})
