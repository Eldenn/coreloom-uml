import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import { createProposal } from '#app/architecture-proposals/services/proposal-writes'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { AGENT, itemsOf, proposalSetup, propose } from '#tests/helpers/architecture-proposals'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { json } from '#tests/helpers/model-views'

/** A GitHub token shape, built at run time so no scanner reads one in the sources. */
const GITHUB_TOKEN = ['ghp', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('_')
const OFF = { enabled: false, rollout: 0, rules: [] }
const worker = { op: 'create_element', key: 'worker', kind: 'container', label: 'Worker' }

test.group('Architecture proposals - the one door', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('a field named like a token refuses the batch without repeating it', async ({
    client,
    assert,
  }) => {
    const { project } = await proposalSetup(client, 'proposals-door-field@example.com')
    const result = await createProposal(
      project,
      { summary: 'Workers', changes: [{ ...worker, [GITHUB_TOKEN]: 'x' }] },
      AGENT,
    )
    assert.isFalse(result.ok)
    if (result.ok || result.reason !== 'invalid') throw new Error('expected a refusal')
    assert.deepEqual(
      result.problems.map((problem) => problem.code),
      ['secret_like'],
    )
    assert.notInclude(JSON.stringify(result), GITHUB_TOKEN)
    assert.lengthOf(await ArchitectureProposal.query().where('projectId', project.id), 0)
  })

  test('a key holding a token after an underscore is refused', async ({ client, assert }) => {
    const { project } = await proposalSetup(client, 'proposals-door-key@example.com')
    const result = await createProposal(
      project,
      { summary: 'Workers', changes: [{ ...worker, key: `x_${GITHUB_TOKEN}` }] },
      AGENT,
    )
    assert.isFalse(result.ok)
    if (result.ok || result.reason !== 'invalid') throw new Error('expected a refusal')
    assert.equal(result.problems[0]?.code, 'secret_like')
    assert.notInclude(JSON.stringify(result), GITHUB_TOKEN)
  })

  test('a kind in an update is refused: no operation changes a kind', async ({
    client,
    assert,
  }) => {
    const { project } = await proposalSetup(client, 'proposals-door-kind@example.com')
    const result = await createProposal(
      project,
      { summary: 'Kinds', changes: [{ op: 'update_element', key: 'api', kind: 'system' }] },
      AGENT,
    )
    assert.isFalse(result.ok)
    if (result.ok || result.reason !== 'invalid') throw new Error('expected a refusal')
    assert.equal(result.problems[0]?.index, 0)
  })

  test('a bidirectional control in the summary is refused', async ({ client, assert }) => {
    const { project } = await proposalSetup(client, 'proposals-door-bidi@example.com')
    const result = await createProposal(
      project,
      { summary: 'Add \u202Eworker', changes: [worker] },
      AGENT,
    )
    assert.isFalse(result.ok)
    if (result.ok || result.reason !== 'invalid') throw new Error('expected a refusal')
    assert.lengthOf(await ArchitectureProposal.query().where('projectId', project.id), 0)
  })

  test("a source's branch and commit are checked, refused rather than cut", async ({
    client,
    assert,
  }) => {
    const { project } = await proposalSetup(client, 'proposals-door-source@example.com')
    const batch = { summary: 'Workers', changes: [worker] }
    for (const source of [
      { ...AGENT, branch: 'feature/a..b' },
      { ...AGENT, branch: 'x'.repeat(201) },
      { ...AGENT, branch: 'main\u202E' },
      { ...AGENT, branch: `x_${GITHUB_TOKEN}` },
      { ...AGENT, commitSha: 'not-a-sha' },
    ]) {
      const result = await createProposal(project, batch, source)
      assert.isFalse(result.ok, JSON.stringify(source.branch ?? source.commitSha).slice(0, 40))
      if (result.ok || result.reason !== 'invalid') throw new Error('expected a refusal')
      assert.equal(result.problems[0]?.code, 'invalid_source')
      assert.notInclude(JSON.stringify(result), GITHUB_TOKEN)
    }
    const stored = await createProposal(project, batch, {
      ...AGENT,
      branch: 'feature/payments',
      commitSha: 'abc1234',
    })
    assert.isTrue(stored.ok)
    if (!stored.ok) return
    assert.equal(stored.proposal.branch, 'feature/payments')
  })

  test('createProposal answers not_found while a flag is off for the owner', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-door-flags@example.com')
    await updateFlag(FeatureFlagKey.ArchitectureAgents, OFF, user)
    assert.deepEqual(await createProposal(project, { summary: 'W', changes: [worker] }, AGENT), {
      ok: false,
      reason: 'not_found',
    })
    assert.lengthOf(await ArchitectureProposal.query().where('projectId', project.id), 0)
  })

  test("an update's texts are edited only where it sends them", async ({ client, assert }) => {
    const { user, project } = await proposalSetup(client, 'proposals-door-edit@example.com')
    const { proposal } = await propose(project, [
      { op: 'update_element', key: 'api', technology: 'Go' },
    ])
    const [item] = await itemsOf(proposal)

    const added = await client
      .patch(`/proposal-items/${item.id}`)
      .headers(json)
      .loginAs(user)
      .json({ description: 'Serves the shop' })
    added.assertStatus(422)
    assert.equal(added.body().error.code, 'nothing_to_edit')
    assert.deepEqual(added.body().error.fields, ['technology'])

    const edited = await client
      .patch(`/proposal-items/${item.id}`)
      .headers(json)
      .loginAs(user)
      .json({ technology: 'Go 1.24' })
    edited.assertStatus(200)
    const stored = await ArchitectureProposalItem.findOrFail(item.id)
    assert.equal(stored.fingerprintHash, item.fingerprintHash)
    assert.deepEqual(stored.change, { op: 'update_element', key: 'api', technology: 'Go 1.24' })
  })

  test('an edited text that looks like a token is refused without repeating it', async ({
    client,
    assert,
  }) => {
    const { user, project } = await proposalSetup(client, 'proposals-door-edit-secret@example.com')
    const { proposal } = await propose(project, [worker])
    const [item] = await itemsOf(proposal)

    const refused = await client
      .patch(`/proposal-items/${item.id}`)
      .headers(json)
      .loginAs(user)
      .json({ description: `Uses ${GITHUB_TOKEN}` })
    refused.assertStatus(422)
    assert.equal(refused.body().error.code, 'invalid_edit')
    assert.notInclude(JSON.stringify(refused.body()), GITHUB_TOKEN)
  })
})
