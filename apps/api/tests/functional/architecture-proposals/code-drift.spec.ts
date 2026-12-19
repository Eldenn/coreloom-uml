import app from '@adonisjs/core/services/app'
import drive from '@adonisjs/drive/services/main'
import db from '@adonisjs/lucid/services/db'
import { domainKey } from '@coreloom-uml/codemap'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { test } from '@japa/runner'
import { DRIFT_RATIONALES, DRIFT_SUMMARY } from '#app/architecture-proposals/constants/code-drift'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import { computeMapDrift } from '#app/architecture-proposals/services/code-drift'
import { createProposal } from '#app/architecture-proposals/services/proposal-writes'
import type { ProposalOutput } from '#app/architecture-proposals/validators/architecture-proposals-output'
import { CODE_MAP_LIMITS } from '#app/code-maps/constants/code-map'
import CodeMap from '#app/code-maps/models/code-map'
import { pruneCodeMaps } from '#app/code-maps/services/code-map-pruning'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import DeliverWebhookJob from '#app/jobs/deliver-webhook_job'
import { setElementCodeLinks } from '#app/model/services/element-code-links'
import { createRelation } from '#app/model/services/model-writes'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'
import WebhookResolver from '#app/webhooks/services/webhook-resolver'
import { AGENT, itemsOf, propose } from '#tests/helpers/architecture-proposals'
import {
  apiMap,
  codeProposals,
  DRIFT_REPOSITORY,
  driftFolder,
  driftService,
  driftSetup,
  FIRST_MAP,
  readyMap,
  runDrift,
  SECOND_MAP,
  THIRD_MAP,
} from '#tests/helpers/drift-maps'
import { withDefaultFlags } from '#tests/helpers/feature-flags'
import { json, ON } from '#tests/helpers/model-views'
import { createTestWebhook, FakeWebhookResolver, stubDispatch } from '#tests/helpers/webhooks'

/*
 * The architecture drift at a ready code map (`ComputeArchitectureDriftJob`, `computeMapDrift`):
 * maps built by hand, stored as the routes store them, the job run the way the worker runs it.
 * The queueing itself (after an upload, a `map push` or a GitHub import) is in
 * `code-drift-queue.spec.ts`.
 */

const OFF = { enabled: false, rollout: 0, rules: [] }

/** Each operation of a proposal as `[op, target, status]`, in the order sent. */
const opsOf = async (proposal: Pick<ArchitectureProposal, 'id'>) =>
  (await itemsOf(proposal)).map((item) => {
    const change = item.change as { op: string; key?: string; fromKey?: string; toKey?: string }
    return [change.op, change.key ?? `${change.fromKey}->${change.toKey}`, item.status]
  })

test.group('Architecture drift: the job', (group) => {
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    return () => drive.restore()
  })

  test('the first map of a branch is a baseline: nothing is proposed', async ({
    client,
    assert,
  }) => {
    const { project } = await driftSetup(client, 'drift-baseline@example.com')
    const first = await readyMap(project, FIRST_MAP)

    assert.deepEqual(await computeMapDrift(first.id), { outcome: 'baseline' })
    assert.lengthOf(await codeProposals(project), 0)
  })

  test('proposes what changed since the previous map, with fixed texts and evidence from the map', async ({
    client,
    assert,
  }) => {
    const { project, ids } = await driftSetup(client, 'drift-stored@example.com')
    const first = await readyMap(project, FIRST_MAP)
    const second = await readyMap(project, SECOND_MAP)

    await runDrift(second.id)

    const [proposal, ...more] = await codeProposals(project)
    assert.lengthOf(more, 0)
    assert.equal(proposal.summary, DRIFT_SUMMARY)
    assert.equal(proposal.codeMapId, second.id)
    assert.equal(proposal.baseCodeMapId, first.id)
    assert.equal(proposal.branch, 'main')
    assert.equal(proposal.commitSha, 'abc1234')
    assert.equal(proposal.status, 'pending')
    assert.deepEqual(await opsOf(proposal), [
      // O4: the agent's "Payments" is linked to the new domain, never duplicated.
      ['link_code', 'pay', 'pending'],
      ['create_relation', 'orders->billing', 'pending'],
      ['deprecate_element', 'legacy', 'pending'],
    ])
    const items = await itemsOf(proposal)
    assert.deepEqual(items[0]?.change, {
      op: 'link_code',
      key: 'pay',
      codeKeyPattern: domainKey(driftFolder('payments')),
      match: 'exact',
      rationale: DRIFT_RATIONALES.linkByName,
      evidence: [{ path: driftFolder('payments'), codeKey: domainKey(driftFolder('payments')) }],
    })
    assert.equal(items[0]?.elementId, ids.pay)
    assert.deepEqual(items[1]?.change, {
      op: 'create_relation',
      fromKey: 'orders',
      toKey: 'billing',
      label: 'Uses',
      rationale: DRIFT_RATIONALES.createRelation,
      // The importing file first, then the imported one.
      evidence: [
        { path: driftService('orders'), codeKey: driftService('orders') },
        { path: driftService('billing'), codeKey: driftService('billing') },
      ],
    })
  })

  test('a second run for the same map stores nothing new', async ({ client, assert }) => {
    const { project } = await driftSetup(client, 'drift-twice@example.com')
    await readyMap(project, FIRST_MAP)
    const second = await readyMap(project, SECOND_MAP)

    await runDrift(second.id)
    const run = await computeMapDrift(second.id)

    assert.deepEqual(run, { outcome: 'already' })
    assert.lengthOf(await codeProposals(project), 1)
  })

  test('a new domain whose folder name looks like a secret stores no operation, even with its evidence too long to show', async ({
    client,
    assert,
  }) => {
    const { project } = await driftSetup(client, 'drift-secret@example.com')
    await readyMap(project, FIRST_MAP)
    // Its path passes `evidencePath`, so no evidence is kept; its key and label, derived, no
    // longer look like the token they come from.
    const name = `sk-proj-${'A1b2'.repeat(75)}`
    const next = apiMap(['orders', 'billing', 'legacy'])
    next.nodes.push({
      key: domainKey(driftFolder(name)),
      name: 'x',
      path: driftFolder(name),
      kind: 'domain',
    })
    next.header = { ...next.header, nodeCount: next.nodes.length }
    const second = await readyMap(project, next)

    assert.deepEqual(await computeMapDrift(second.id), { outcome: 'no_drift', truncated: 0 })
    assert.lengthOf(await codeProposals(project), 0)
  })

  test('creates a component for a new domain no element is named after, then links it', async ({
    client,
    assert,
  }) => {
    const { project } = await driftSetup(client, 'drift-create@example.com')
    await readyMap(project, FIRST_MAP)
    const second = await readyMap(project, apiMap(['orders', 'billing', 'legacy', 'user-accounts']))

    await runDrift(second.id)

    const [proposal] = await codeProposals(project)
    const items = await itemsOf(proposal)
    const evidence = [
      { path: driftFolder('user-accounts'), codeKey: domainKey(driftFolder('user-accounts')) },
    ]
    assert.deepEqual(
      items.map((item) => item.change),
      [
        {
          op: 'create_element',
          key: 'user_accounts',
          kind: 'component',
          parentKey: 'api',
          label: 'User accounts',
          rationale: DRIFT_RATIONALES.createElement,
          evidence,
        },
        {
          op: 'link_code',
          key: 'user_accounts',
          codeKeyPattern: domainKey(driftFolder('user-accounts')),
          match: 'exact',
          rationale: DRIFT_RATIONALES.linkCreated,
          evidence,
        },
      ],
    )
    assert.deepEqual(items[1]?.dependsOn, [items[0]?.id])
  })

  test('removes a relation whose code dependencies are gone', async ({ client, assert }) => {
    const { project, ids } = await driftSetup(client, 'drift-remove@example.com')
    const related = await createRelation(project, {
      fromId: ids.orders,
      toId: ids.billing,
      label: 'Uses',
    })
    assert.isTrue(related.ok)
    await readyMap(project, apiMap(['orders', 'billing', 'legacy'], [['orders', 'billing']]))
    const second = await readyMap(project, FIRST_MAP)

    await runDrift(second.id)

    const [proposal] = await codeProposals(project)
    assert.deepEqual(await opsOf(proposal), [['remove_relation', 'orders->billing', 'pending']])
  })

  test('maps of another branch or repository are other lanes, and a map without a branch is never compared', async ({
    client,
    assert,
  }) => {
    const { project } = await driftSetup(client, 'drift-lanes@example.com')
    await readyMap(project, FIRST_MAP)
    const other = await readyMap(project, SECOND_MAP, { branch: 'feature/x' })
    const fork = await readyMap(project, SECOND_MAP, {
      repositoryUrl: 'https://github.com/acme/fork',
    })
    const loose = await readyMap(project, SECOND_MAP, { branch: null })

    assert.deepEqual(await computeMapDrift(other.id), { outcome: 'baseline' })
    assert.deepEqual(await computeMapDrift(fork.id), { outcome: 'baseline' })
    assert.deepEqual(await computeMapDrift(loose.id), { outcome: 'no_branch' })
    assert.lengthOf(await codeProposals(project), 0)
  })

  test('with a flag off for the owner, or no code link in the project, nothing is proposed', async ({
    client,
    assert,
  }) => {
    const { user, project, ids } = await driftSetup(client, 'drift-off@example.com')
    await readyMap(project, FIRST_MAP)
    const second = await readyMap(project, SECOND_MAP)

    for (const key of [
      FeatureFlagKey.CodeMaps,
      FeatureFlagKey.ArchitectureAgents,
      FeatureFlagKey.ArchitectureModel,
    ]) {
      await updateFlag(key, OFF, user)
      assert.deepEqual(await computeMapDrift(second.id), { outcome: 'off' }, key)
      await updateFlag(key, ON, user)
    }
    for (const id of Object.values(ids)) await setElementCodeLinks(project, id, [])
    assert.deepEqual(await computeMapDrift(second.id), { outcome: 'no_link' })
    assert.lengthOf(await codeProposals(project), 0)
  })

  test('an operation the owner refused is not proposed by the next map (O2): a create_relation and a link_code', async ({
    client,
    assert,
  }) => {
    const { user, project } = await driftSetup(client, 'drift-refused@example.com')
    const first = await readyMap(project, FIRST_MAP)
    await runDrift((await readyMap(project, SECOND_MAP)).id)
    const [old] = await codeProposals(project)
    const [link, relation, deprecation] = await itemsOf(old)
    assert.equal(link?.op, 'link_code')
    assert.equal(relation?.op, 'create_relation')
    for (const item of [link, relation]) {
      const refused = await client
        .post(`/proposal-items/${item?.id}/reject`)
        .headers(json)
        .loginAs(user)
      refused.assertStatus(200)
    }
    // The deprecation still waits, so the old proposal is pending and the next map is computed
    // from its base (the first map): it finds the same new domain and dependency again.
    const third = await readyMap(project, THIRD_MAP)

    await runDrift(third.id)

    const proposals = await codeProposals(project)
    assert.lengthOf(proposals, 2)
    const fresh = proposals[1] as ArchitectureProposal
    assert.equal(fresh.baseCodeMapId, first.id)
    assert.deepEqual(await opsOf(fresh), [
      ['create_element', 'shipping', 'pending'],
      ['link_code', 'shipping', 'pending'],
      ['deprecate_element', 'legacy', 'pending'],
    ])
    assert.equal((await ArchitectureProposal.findOrFail(old.id)).status, 'superseded')
    const oldItems = await itemsOf(old)
    assert.equal(oldItems.find((item) => item.id === deprecation?.id)?.status, 'stale')
    assert.deepEqual(
      oldItems.filter((item) => item.status === 'rejected').map((item) => item.op),
      ['link_code', 'create_relation'],
    )
  })

  test('a second map while a code proposal waits is computed from its base, and supersedes it', async ({
    client,
    assert,
  }) => {
    const { project } = await driftSetup(client, 'drift-supersede@example.com')
    const first = await readyMap(project, FIRST_MAP)
    await runDrift((await readyMap(project, SECOND_MAP)).id)
    const third = await readyMap(project, THIRD_MAP)

    await runDrift(third.id)

    const [old, fresh] = await codeProposals(project)
    assert.equal(old.status, 'superseded')
    assert.isNotNull(old.settledAt)
    assert.deepEqual(await opsOf(old), [
      ['link_code', 'pay', 'stale'],
      ['create_relation', 'orders->billing', 'stale'],
      ['deprecate_element', 'legacy', 'stale'],
    ])
    assert.equal(fresh?.baseCodeMapId, first.id)
    assert.equal(fresh?.codeMapId, third.id)
    // Nothing pending is lost: what the old one proposed is proposed again, with the new domain.
    assert.deepEqual(await opsOf(fresh as ArchitectureProposal), [
      ['link_code', 'pay', 'pending'],
      ['create_element', 'shipping', 'pending'],
      ['link_code', 'shipping', 'pending'],
      ['create_relation', 'orders->billing', 'pending'],
      ['deprecate_element', 'legacy', 'pending'],
    ])
  })

  test('a run that comes after a newer map of its branch proposed stores nothing', async ({
    client,
    assert,
  }) => {
    const { project } = await driftSetup(client, 'drift-late@example.com')
    await readyMap(project, FIRST_MAP)
    const second = await readyMap(project, SECOND_MAP)
    const third = await readyMap(project, THIRD_MAP)

    await runDrift(third.id)

    assert.deepEqual(await computeMapDrift(second.id), { outcome: 'superseded' })
    assert.lengthOf(await codeProposals(project), 1)
  })

  test('two repositories on one branch are two lanes: neither takes the other as base nor supersedes it', async ({
    client,
    assert,
  }) => {
    const { project } = await driftSetup(client, 'drift-two-repos@example.com')
    const other = { repositoryUrl: 'https://github.com/acme/other' }
    const a1 = await readyMap(project, FIRST_MAP)
    await runDrift((await readyMap(project, SECOND_MAP)).id)
    const [pa] = await codeProposals(project)

    // Repository B's first map on `main` is its own baseline, not a drift from A's base.
    // B proposes what A does not (the shipping domain): an operation pending in A would be dropped.
    const b1 = await readyMap(project, SECOND_MAP, other)
    assert.deepEqual(await computeMapDrift(b1.id), { outcome: 'baseline' })
    const b2 = await readyMap(project, THIRD_MAP, other)
    await runDrift(b2.id)
    // A's next map is not "older" than B's proposal: it is computed from A's own base.
    const a3 = await readyMap(project, THIRD_MAP)
    await runDrift(a3.id)

    const proposals = await codeProposals(project)
    assert.deepEqual(
      proposals.map((p) => [p.codeMapId, p.baseCodeMapId, p.repositoryUrl, p.status]),
      [
        [pa?.codeMapId, a1.id, DRIFT_REPOSITORY, 'superseded'],
        [b2.id, b1.id, other.repositoryUrl, 'pending'],
        [a3.id, a1.id, DRIFT_REPOSITORY, 'pending'],
      ],
    )
  })

  test('under the project lock, a code proposal of a map older than, or the same as, one of its lane is refused', async ({
    client,
    assert,
  }) => {
    const { project } = await driftSetup(client, 'drift-race@example.com')
    const first = await readyMap(project, FIRST_MAP)
    const second = await readyMap(project, SECOND_MAP)
    const third = await readyMap(project, THIRD_MAP)
    await runDrift(third.id)
    const batch = {
      summary: DRIFT_SUMMARY,
      changes: [{ op: 'deprecate_element', key: 'legacy', rationale: 'x' }],
    }
    const source = (codeMapId: number, repositoryUrl = DRIFT_REPOSITORY) => ({
      origin: 'code' as const,
      codeMapId,
      baseCodeMapId: first.id,
      branch: 'main',
      repositoryUrl,
      commitSha: 'abc1234',
    })

    // As a worker that passed the guard before the newer map's proposal was stored would send it.
    assert.deepEqual(await createProposal(project, batch, source(second.id)), {
      ok: false,
      reason: 'outdated',
    })
    assert.deepEqual(await createProposal(project, batch, source(third.id)), {
      ok: false,
      reason: 'outdated',
    })
    const [only, ...more] = await codeProposals(project)
    assert.lengthOf(more, 0)
    assert.equal(only?.status, 'pending')
    // Another repository on the same branch is another lane.
    const elsewhere = await createProposal(
      project,
      batch,
      source(second.id, 'https://github.com/acme/other'),
    )
    assert.isTrue(elsewhere.ok)
  })

  test('the same GitHub repository written two ways is one lane, stored canonical and lower-cased', async ({
    client,
    assert,
  }) => {
    const { project } = await driftSetup(client, 'drift-canonical@example.com')
    const first = await readyMap(project, FIRST_MAP, {
      repositoryUrl: 'https://www.github.com/Acme/Shop.git',
    })
    const second = await readyMap(project, SECOND_MAP, { repositoryUrl: 'github.com/acme/shop/' })

    await runDrift(second.id)

    const [proposal] = await codeProposals(project)
    assert.equal(proposal?.baseCodeMapId, first.id)
    assert.equal(proposal?.repositoryUrl, 'https://github.com/acme/shop')
    // Another host keeps its raw value: its own lane.
    const gitlab = await readyMap(project, SECOND_MAP, {
      repositoryUrl: 'https://gitlab.com/Acme/Shop',
    })
    assert.deepEqual(await computeMapDrift(gitlab.id), { outcome: 'baseline' })
  })

  test('past the batch, new domains take half and a deprecation still comes; what was left out comes once the proposal is settled', async ({
    client,
    assert,
  }) => {
    const { user, project } = await driftSetup(client, 'drift-cap@example.com')
    const names = Array.from({ length: 30 }, (_, i) => `d${String(i).padStart(2, '0')}`)
    const first = await readyMap(project, FIRST_MAP)
    // Legacy is gone: a deprecation, behind 30 new domains (60 operations).
    const many = apiMap(['orders', 'billing', ...names])
    const second = await readyMap(project, many)

    assert.deepInclude(await computeMapDrift(second.id), { outcome: 'stored', truncated: 36 })
    const [proposal] = await codeProposals(project)
    const ops = await opsOf(proposal as ArchitectureProposal)
    assert.lengthOf(ops, 25)
    assert.deepEqual(ops.at(-1), ['deprecate_element', 'legacy', 'pending'])
    assert.equal(ops.filter(([op]) => op === 'create_element').length, 12)
    assert.equal(proposal?.truncated, 36)

    // The owner refuses all of it: the proposal is settled.
    ;(
      await client.post(`/proposals/${proposal?.id}/reject-rest`).headers(json).loginAs(user)
    ).assertStatus(200)
    const third = await readyMap(project, many)
    await runDrift(third.id)

    const [, next] = await codeProposals(project)
    // Computed from the same base: the next twelve domains, none of what was refused.
    assert.equal(next?.baseCodeMapId, first.id)
    const created = (await opsOf(next as ArchitectureProposal))
      .filter(([op]) => op === 'create_element')
      .map(([, key]) => key)
    assert.deepEqual(created, names.slice(12, 24))
    assert.equal(next?.truncated, 12)
  })

  test('a computation from a reused truncated base that stores nothing ends the reuse: the next map takes the previous one as base', async ({
    client,
    assert,
  }) => {
    const { user, project } = await driftSetup(client, 'drift-unfreeze@example.com')
    const names = Array.from({ length: 30 }, (_, i) => `d${String(i).padStart(2, '0')}`)
    await readyMap(project, FIRST_MAP)
    await runDrift((await readyMap(project, apiMap(['orders', 'billing', ...names]))).id)
    const [truncated] = await codeProposals(project)
    ;(
      await client.post(`/proposals/${truncated?.id}/reject-rest`).headers(json).loginAs(user)
    ).assertStatus(200)

    // The code went back to the base: from the reused base, nothing changed.
    const third = await readyMap(project, FIRST_MAP)
    assert.deepEqual(await computeMapDrift(third.id), { outcome: 'no_drift', truncated: 0 })
    await truncated?.refresh()
    assert.equal(truncated?.truncated, 0)

    const fourth = await readyMap(project, SECOND_MAP)
    await runDrift(fourth.id)
    const [, next] = await codeProposals(project)
    assert.equal(next?.baseCodeMapId, third.id)
  })

  test('a truncated proposal whose base is gone says how many operations are lost', async ({
    client,
    assert,
  }) => {
    const { user, project } = await driftSetup(client, 'drift-lost@example.com')
    const names = Array.from({ length: 30 }, (_, i) => `d${String(i).padStart(2, '0')}`)
    const first = await readyMap(project, FIRST_MAP)
    await runDrift((await readyMap(project, apiMap(['orders', 'billing', ...names]))).id)
    const [truncated] = await codeProposals(project)
    ;(
      await client.post(`/proposals/${truncated?.id}/reject-rest`).headers(json).loginAs(user)
    ).assertStatus(200)
    await CodeMap.query().where('id', first.id).delete()

    const third = await readyMap(project, SECOND_MAP)
    assert.deepInclude(await computeMapDrift(third.id), { truncatedLost: 36 })
    await truncated?.refresh()
    assert.equal(truncated?.truncated, 0)
  })

  test('secret-named new domains sorted first never keep a legitimate one out of the window', async ({
    client,
    assert,
  }) => {
    const { project } = await driftSetup(client, 'drift-secret-window@example.com')
    await readyMap(project, FIRST_MAP)
    // 25 folders named like GitHub tokens, sorted before "payments": 50 operations.
    const secrets = Array.from(
      { length: 25 },
      (_, i) => `ghp_${String(i).padStart(2, '0')}${'a'.repeat(34)}`,
    )
    const next = await readyMap(
      project,
      apiMap(['orders', 'billing', 'payments', ...secrets], [['orders', 'billing']]),
    )

    assert.deepInclude(await computeMapDrift(next.id), { outcome: 'stored', truncated: 0 })
    const [proposal] = await codeProposals(project)
    assert.deepEqual(await opsOf(proposal as ArchitectureProposal), [
      ['link_code', 'pay', 'pending'],
      ['create_relation', 'orders->billing', 'pending'],
      ['deprecate_element', 'legacy', 'pending'],
    ])
  })

  test('pruning keeps only the base of the latest code proposal of a lane, not an old superseded truncated one', async ({
    client,
    assert,
  }) => {
    const { project } = await driftSetup(client, 'drift-prune-latest@example.com')
    const m1 = await readyMap(project, FIRST_MAP)
    const m2 = await readyMap(project, FIRST_MAP)
    const batch = (key: string) => ({
      summary: DRIFT_SUMMARY,
      changes: [{ op: 'deprecate_element', key, rationale: 'x' }],
    })
    const source = (codeMapId: number, baseCodeMapId: number, truncated: number) => ({
      origin: 'code' as const,
      codeMapId,
      baseCodeMapId,
      branch: 'main',
      repositoryUrl: DRIFT_REPOSITORY,
      commitSha: 'abc1234',
      truncated,
    })
    const old = await createProposal(
      project,
      batch('legacy'),
      source((await readyMap(project, FIRST_MAP)).id, m1.id, 5),
    )
    assert.isTrue(old.ok)
    const latest = await createProposal(
      project,
      batch('billing'),
      source((await readyMap(project, FIRST_MAP)).id, m2.id, 0),
    )
    assert.isTrue(latest.ok)
    for (let n = 0; n < CODE_MAP_LIMITS.perProject; n += 1) await readyMap(project, SECOND_MAP)

    await db.transaction((trx) => pruneCodeMaps(project.id, trx))

    const kept = (await CodeMap.query().where('projectId', project.id)).map((row) => row.id)
    assert.include(kept, m2.id)
    assert.notInclude(kept, m1.id)
    assert.lengthOf(kept, CODE_MAP_LIMITS.perProject + 1)
  })

  test('the base map of every lane survives pruning; a lane whose base is gone anyway keeps its proposal (base_gone)', async ({
    client,
    assert,
  }) => {
    const { project } = await driftSetup(client, 'drift-prune-lanes@example.com')
    const other = { repositoryUrl: 'https://github.com/acme/other' }
    const a1 = await readyMap(project, FIRST_MAP)
    await runDrift((await readyMap(project, SECOND_MAP)).id)
    // B proposes what A does not (the shipping domain): an operation pending in A would be dropped.
    const b1 = await readyMap(project, SECOND_MAP, other)
    await runDrift((await readyMap(project, THIRD_MAP, other)).id)
    for (let n = 0; n < CODE_MAP_LIMITS.perProject; n += 1) await readyMap(project, SECOND_MAP)

    await db.transaction((trx) => pruneCodeMaps(project.id, trx))

    const kept = (await CodeMap.query().where('projectId', project.id)).map((row) => row.id)
    assert.lengthOf(kept, CODE_MAP_LIMITS.perProject + 2)
    assert.includeMembers(kept, [a1.id, b1.id])

    // B's base deleted anyway: B's next map proposes nothing, and B's proposal still waits.
    await CodeMap.query().where('id', b1.id).delete()
    const b3 = await readyMap(project, THIRD_MAP, other)
    assert.deepEqual(await computeMapDrift(b3.id), { outcome: 'base_gone' })
    const lanes = (await codeProposals(project)).map((p) => [p.repositoryUrl, p.status])
    assert.deepEqual(lanes, [
      [DRIFT_REPOSITORY, 'pending'],
      [other.repositoryUrl, 'pending'],
    ])
  })

  test('the base map of a pending code proposal survives pruning, one map past the limit at most', async ({
    client,
    assert,
  }) => {
    const { project } = await driftSetup(client, 'drift-prune@example.com')
    const first = await readyMap(project, FIRST_MAP)
    const second = await readyMap(project, SECOND_MAP)
    await runDrift(second.id)
    for (let n = 0; n < CODE_MAP_LIMITS.perProject; n += 1) await readyMap(project, SECOND_MAP)

    await db.transaction((trx) => pruneCodeMaps(project.id, trx))

    const kept = (await CodeMap.query().where('projectId', project.id)).map((row) => row.id)
    assert.lengthOf(kept, CODE_MAP_LIMITS.perProject + 1)
    assert.include(kept, first.id)
    assert.notInclude(kept, second.id)
    const [proposal] = await codeProposals(project)
    assert.equal(proposal.baseCodeMapId, first.id)
  })
})

test.group('Architecture drift: webhooks and the output', (group) => {
  let dispatched: ReturnType<typeof stubDispatch>
  group.each.setup(() => withDefaultFlags())
  group.each.setup(() => {
    drive.fake()
    app.container.swap(
      WebhookResolver,
      () => new FakeWebhookResolver({ 'hooks.example.com': ['93.184.216.34'] }),
    )
    dispatched = stubDispatch(DeliverWebhookJob)
    return () => {
      dispatched.restore()
      app.container.restore(WebhookResolver)
      drive.restore()
    }
  })

  test('a code proposal emits proposal.created, and proposal.settled for the one it supersedes', async ({
    client,
    assert,
  }) => {
    const { project } = await driftSetup(client, 'drift-webhooks@example.com')
    const { endpoint } = await createTestWebhook(project, {
      events: ['proposal.created', 'proposal.settled'],
    })
    await readyMap(project, FIRST_MAP)
    await runDrift((await readyMap(project, SECOND_MAP)).id)
    await runDrift((await readyMap(project, THIRD_MAP)).id)
    const [first, second] = await codeProposals(project)

    const deliveries = await WebhookDelivery.query()
      .where('webhookEndpointId', endpoint.id)
      .orderBy('id', 'asc')
    assert.deepEqual(
      deliveries.map((delivery) => {
        const { id, origin, status } = JSON.parse(delivery.body).proposal
        return [delivery.event, { id, origin, status }]
      }),
      [
        ['proposal.created', { id: first.id, origin: 'code', status: 'pending' }],
        ['proposal.settled', { id: first.id, origin: 'code', status: 'superseded' }],
        ['proposal.created', { id: second?.id, origin: 'code', status: 'pending' }],
      ],
    )
    assert.lengthOf(dispatched.sent, 3)
  })

  test('codeMapRepositoryUrl names the repository of a code proposal map, null for another host, a deleted map or an agent', async ({
    client,
    assert,
  }) => {
    const { user, project } = await driftSetup(client, 'drift-repository@example.com')
    await readyMap(project, FIRST_MAP)
    const second = await readyMap(project, SECOND_MAP)
    await runDrift(second.id)
    const [proposal] = await codeProposals(project)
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
    const read = async (id: number) => {
      const response = await client.get(`/proposals/${id}`).headers(json).loginAs(user)
      response.assertStatus(200)
      return (response.body() as { proposal: ProposalOutput }).proposal
    }

    assert.equal((await read(proposal.id)).codeMapRepositoryUrl, DRIFT_REPOSITORY)
    assert.isNull((await read(agent.proposal.id)).codeMapRepositoryUrl)
    const listed = await client.get(`/projects/${project.id}/proposals`).headers(json).loginAs(user)
    assert.deepEqual(
      (listed.body() as { data: ProposalOutput[] }).data.map((item) => item.codeMapRepositoryUrl),
      [null, DRIFT_REPOSITORY],
    )

    await CodeMap.query()
      .where('id', second.id)
      .update({ repositoryUrl: 'https://gitlab.com/acme/shop' })
    assert.isNull((await read(proposal.id)).codeMapRepositoryUrl)
    ;(await client.delete(`/code-maps/${second.id}`).headers(json).loginAs(user)).assertStatus(204)
    const gone = await read(proposal.id)
    assert.isNull(gone.codeMapId)
    assert.isNull(gone.codeMapRepositoryUrl)
  })
})
