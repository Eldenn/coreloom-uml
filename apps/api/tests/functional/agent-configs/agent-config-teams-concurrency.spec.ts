import { test } from '@japa/runner'
import AgentConfig from '#app/agent-configs/models/agent-config'
import { createRole } from '#app/agent-configs/services/agent-roles'
import { createTeam, teamsOf } from '#app/agent-configs/services/agent-teams'
import User from '#app/users/models/user'

/*
 * Outside the global transaction, since one connection could not show two transactions waiting on
 * each other. The account is deleted afterwards, with everything it holds. The service is called
 * directly, as the route does once the flags are checked.
 */
test.group('Agent configs - teams, at once', () => {
  test('one agent sent to two teams at once ends in one', async ({ assert, cleanup }) => {
    const user = await User.create({
      email: 'agent-teams-race@example.com',
      password: 'a-very-strong-passphrase',
    })
    cleanup(() => user.delete())
    const config = await AgentConfig.create({
      userId: user.id,
      projectId: null,
      name: 'Storefront',
      targets: ['claude-code'],
      revision: 1,
    })
    for (const slug of ['a', 'b', 'shared']) {
      await createRole(config.id, user, {
        slug,
        name: slug,
        description: slug,
        mission: slug,
        rights: ['read'],
      })
    }

    const outcomes = await Promise.all(
      ['a', 'b'].map((lead) =>
        createTeam(config.id, user, {
          name: lead,
          purpose: 'Works.',
          mode: 'parallel',
          lead,
          members: ['shared'],
        }),
      ),
    )

    assert.isTrue(outcomes.every((outcome) => 'team' in outcome))
    const teams = (await teamsOf(config)).map(({ team }) => team)
    assert.lengthOf(teams, 2)
    assert.lengthOf(
      teams.filter((team) => team.members.includes('shared')),
      1,
    )
    assert.equal((await AgentConfig.findOrFail(config.id)).revision, 6)
  })
})
