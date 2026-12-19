import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import { appKey, domainKey } from '@coreloom-uml/codemap'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import RepositorySandbox from '#app/assistant/services/repository-sandbox'
import { queueArchitectureDrift } from '#app/code-maps/services/code-map-ready'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import ComputeArchitectureDriftJob from '#app/jobs/compute-architecture-drift_job'
import LanguageModels from '#app/llm/services/language-models'
import { setElementCodeLinks } from '#app/model/services/element-code-links'
import { createElement } from '#app/model/services/model-writes'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import {
  codeProposals,
  driftFolder,
  FIRST_MAP,
  readyMap,
  runDrift,
  SECOND_MAP,
} from '#tests/helpers/drift-maps'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { stubDispatch } from '#tests/helpers/webhooks'

/*
 * `ComputeArchitectureDriftJob` holds a map id and nothing else, and computes the drift with no
 * model call and no sandbox: both are swapped for fakes that throw on any use.
 */

const ON = { enabled: true, rollout: 100, rules: [] }

class ThrowingLanguageModels extends LanguageModels {
  override create(): never {
    throw new Error('The drift called a model')
  }
}

class ThrowingSandboxes extends RepositorySandbox {
  override configured(): boolean {
    throw new Error('The drift asked for a sandbox')
  }
  override async create(): Promise<never> {
    throw new Error('The drift opened a sandbox')
  }
  override async resume(): Promise<never> {
    throw new Error('The drift resumed a sandbox')
  }
}

async function owner() {
  const user = await User.create({
    email: `drift-unit-${Math.random().toString(36).slice(2)}@example.com`,
    password: 'a-very-strong-passphrase',
  })
  for (const key of [
    FeatureFlagKey.ArchitectureModel,
    FeatureFlagKey.ArchitectureAgents,
    FeatureFlagKey.CodeMaps,
  ])
    await updateFlag(key, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  const api = await createElement(project, { key: 'api', kind: 'container', label: 'API' })
  const legacy = await createElement(project, {
    key: 'legacy',
    kind: 'component',
    label: 'Legacy',
    parentId: api.ok ? api.value.id : null,
  })
  if (!api.ok || !legacy.ok) throw new Error('Could not create the model')
  await setElementCodeLinks(project, api.value.id, [appKey('apps/api')])
  await setElementCodeLinks(project, legacy.value.id, [domainKey(driftFolder('legacy'))])
  return { user, project }
}

test.group('ComputeArchitectureDriftJob', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    app.container.swap(LanguageModels, () => new ThrowingLanguageModels())
    app.container.swap(RepositorySandbox, () => new ThrowingSandboxes())
    return () => {
      app.container.restore(LanguageModels)
      app.container.restore(RepositorySandbox)
      drive.restore()
    }
  })

  test('its data hold the map id only', async ({ assert }) => {
    const { user, project } = await owner()
    const codeMap = await readyMap(project, FIRST_MAP)
    const queued = stubDispatch(ComputeArchitectureDriftJob)
    try {
      assert.isTrue(await queueArchitectureDrift(codeMap, user))
    } finally {
      queued.restore()
    }
    assert.deepEqual(queued.sent, [{ codeMapId: codeMap.id }])
  })

  test('computes and stores the drift with no model call and no sandbox', async ({ assert }) => {
    const { project } = await owner()
    await readyMap(project, FIRST_MAP)
    const second = await readyMap(project, SECOND_MAP)

    await runDrift(second.id)

    const [proposal] = await codeProposals(project)
    assert.equal(proposal?.codeMapId, second.id)
  })
})
