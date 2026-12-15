import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import Milestone from '#app/milestones/models/milestone'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import {
  addView,
  architecture,
  c4,
  elementOf,
  json,
  owner,
  renameInModel,
} from '#tests/helpers/model-views'

const OFF = { enabled: false, rollout: 0, rules: [] }

test.group('Architecture model - milestones', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('a milestone keeps the model, compares it with today and restores the views only', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'model-milestone@example.com')
    const linked = await architecture(client, user, project.id)
    await addView(client, user, linked.id, c4([{ id: 'api', label: 'API' }]))
    const base = `/architectures/${linked.id}/milestones`

    const created = await client.post(base).headers(json).loginAs(user).json({ name: 'v1' })
    created.assertStatus(201)
    const id = created.body().milestone.id as number
    const row = await Milestone.findOrFail(id)
    assert.deepEqual(
      row.model?.elements.map(({ key, label }) => [key, label]),
      [['api', 'API']],
    )

    await renameInModel(project, 'api', 'Backend')
    const shown = await client.get(`${base}/${id}`).headers(json).loginAs(user)
    shown.assertStatus(200)
    const { model, modelDelta } = shown.body().milestone
    assert.equal(model.elements[0].label, 'API')
    assert.deepEqual(modelDelta.changedElements, [{ key: 'api', attributes: ['label'] }])
    assert.deepEqual(modelDelta.addedElements, [])
    assert.deepEqual(modelDelta.removedElements, [])

    // The list still leaves the kept content out.
    const listed = await client.get(base).headers(json).loginAs(user)
    assert.notProperty(listed.body().data[0], 'model')

    ;(await client.post(`${base}/${id}/restore`).headers(json).loginAs(user)).assertStatus(200)
    assert.equal((await elementOf(project.id, 'api')).label, 'Backend')

    // Kept, but not answered while the flag is off.
    await updateFlag(FeatureFlagKey.ArchitectureModel, OFF, user)
    const hidden = await client.get(`${base}/${id}`).headers(json).loginAs(user)
    assert.include(hidden.body().milestone, { model: null, modelDelta: null })
    assert.isNotNull((await Milestone.findOrFail(id)).model)
  })

  test('keeps no model while the flag is off, nor outside a project', async ({
    client,
    assert,
  }) => {
    const { user, project } = await owner(client, 'model-milestone-off@example.com')
    const linked = await architecture(client, user, project.id)
    await addView(client, user, linked.id, c4([{ id: 'api', label: 'API' }]))
    const loose = await architecture(client, user, null)
    await updateFlag(FeatureFlagKey.ArchitectureModel, OFF, user)

    for (const { id: architectureId } of [linked, loose]) {
      const base = `/architectures/${architectureId}/milestones`
      const created = await client.post(base).headers(json).loginAs(user).json({ name: 'v1' })
      created.assertStatus(201)
      const shown = await client
        .get(`${base}/${created.body().milestone.id}`)
        .headers(json)
        .loginAs(user)
      assert.include(shown.body().milestone, { model: null, modelDelta: null })
    }
  })
})
