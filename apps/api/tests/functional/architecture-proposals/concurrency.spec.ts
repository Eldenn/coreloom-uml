import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import { acceptItem } from '#app/architecture-proposals/services/proposal-reviews'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import ModelElement from '#app/model/models/model-element'
import { createElement } from '#app/model/services/model-writes'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { itemsOf, propose } from '#tests/helpers/architecture-proposals'

/*
 * Concurrent accepts, outside the global transaction (one connection could not show two
 * transactions waiting on each other): each test creates its own account and deletes it, which
 * takes its project, model and proposals with it. The services are called directly, as the
 * routes do once the flags and the owner are checked. `createProposal` checks the flags of the
 * project's owner itself, so both are turned on for the test and their stored rows (global, and
 * committed here) are put back as they were afterwards.
 */

const PROPOSAL_FLAGS = [FeatureFlagKey.ArchitectureModel, FeatureFlagKey.ArchitectureAgents]
const ON = { enabled: true, rollout: 100, rules: [] }

type FlagRow = { key: string; state: unknown; updated_at: Date }

async function account(email: string) {
  const user = await User.create({ email, password: 'a-very-strong-passphrase' })
  const before: FlagRow[] = await db.from('feature_flags').whereIn('key', PROPOSAL_FLAGS)
  for (const key of PROPOSAL_FLAGS) await updateFlag(key, ON, user)
  const restore = async () => {
    await db.from('feature_flag_changes').where('user_id', user.id).delete()
    await db.from('feature_flags').whereIn('key', PROPOSAL_FLAGS).delete()
    if (before.length) {
      await db
        .table('feature_flags')
        .multiInsert(before.map((row) => ({ ...row, state: JSON.stringify(row.state) })))
    }
    await user.delete()
  }
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  const api = await createElement(project, { key: 'api', kind: 'container', label: 'API' })
  if (!api.ok) throw new Error('Could not create the API container')
  return { user, project, restore }
}

test.group('Architecture proposals - concurrent accepts', () => {
  test('two accepts of one operation at once write it once', async ({ assert, cleanup }) => {
    const { project, restore } = await account('proposals-race-one@example.com')
    cleanup(restore)
    const { proposal } = await propose(project, [
      { op: 'create_element', key: 'payments', kind: 'component', parentKey: 'api', label: 'Pay' },
    ])
    const [item] = await itemsOf(proposal)

    const outcomes = await Promise.all([acceptItem(project, item.id), acceptItem(project, item.id)])

    assert.sameMembers(
      outcomes.map((outcome) => outcome.outcome),
      ['accepted', 'not_pending'],
    )
    assert.lengthOf(
      await ModelElement.query().where('projectId', project.id).where('key', 'payments'),
      1,
    )
    assert.equal((await ArchitectureProposalItem.findOrFail(item.id)).status, 'accepted')
  })

  test('two accepts of one project at once queue up, and both apply', async ({
    assert,
    cleanup,
  }) => {
    const { project, restore } = await account('proposals-race-two@example.com')
    cleanup(restore)
    const { proposal } = await propose(project, [
      { op: 'create_element', key: 'payments', kind: 'component', parentKey: 'api', label: 'Pay' },
      { op: 'update_element', key: 'api', technology: 'Node.js', status: 'planned' },
    ])
    const [create, update] = await itemsOf(proposal)
    const revisionBefore = (await ModelElement.query().where('projectId', project.id))
      .map((element) => element.revision)
      .reduce((a, b) => Math.max(a, b), 0)

    const outcomes = await Promise.all([
      acceptItem(project, create.id),
      acceptItem(project, update.id),
    ])

    assert.deepEqual(
      outcomes.map((outcome) => outcome.outcome),
      ['accepted', 'accepted'],
    )
    const elements = await ModelElement.query().where('projectId', project.id).orderBy('key')
    assert.deepEqual(
      elements.map((element) => [element.key, element.status]),
      [
        ['api', 'planned'],
        ['payments', 'current'],
      ],
    )
    // Each write took its own revision, after the other's: the project's lock serialized them.
    const revisions = elements.map((element) => element.revision)
    assert.isTrue(revisions.every((revision) => revision > revisionBefore))
    assert.notEqual(revisions[0], revisions[1])
  })
})
