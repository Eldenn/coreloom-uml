import type { DriftOperation, DriftSource } from '@coreloom-uml/codemap'
import type { ArchitectureModel } from '@coreloom-uml/uml'
import { test } from '@japa/runner'
import { storableChanges } from '#app/architecture-proposals/services/code-drift'

/*
 * What of a drift `createProposal` is given (`storableChanges`): the operations of a domain whose
 * raw name or path looks like a secret are left out with all that derives from them (I1), and the
 * cut at a batch's size never separates a creation from its link (S1).
 */

const MODEL: ArchitectureModel = {
  elements: [
    { key: 'api', kind: 'container', label: 'API', status: 'current', tags: [], links: [] },
  ],
  relations: [],
}

const sourceOf = (name: string): DriftSource => ({
  domainKey: `domain:apps/api/app/${name}`,
  path: `apps/api/app/${name}`,
  name,
})

/** A new domain as the drift says it: its creation, then its link. */
function pair(key: string, name = key, label = key): DriftOperation[] {
  const source = sourceOf(name)
  return [
    {
      op: 'create_element',
      key,
      kind: 'component',
      parentKey: 'api',
      label,
      evidence: [],
      source,
    },
    {
      op: 'link_code',
      key,
      codeKeyPattern: source.domainKey,
      match: 'exact',
      reason: 'created',
      evidence: [],
      source,
    },
  ]
}

const opsOf = (changes: { op: string; key?: string }[]) =>
  changes.map((change) => `${change.op}:${change.key ?? ''}`)

/** The changes `storableChanges` keeps, by op and key. */
const kept = (model: ArchitectureModel, operations: DriftOperation[]) =>
  opsOf(storableChanges(model, operations).changes)

const pairs = (count: number, prefix = 'd') =>
  Array.from({ length: count }, (_, i) => pair(`${prefix}${String(i).padStart(2, '0')}`)).flat()

/** The model with components `e00`… under the API, to deprecate. */
function withElements(count: number): ArchitectureModel {
  return {
    ...MODEL,
    elements: [
      ...MODEL.elements,
      ...Array.from({ length: count }, (_, i) => ({
        key: `e${String(i).padStart(2, '0')}`,
        kind: 'component' as const,
        parentKey: 'api',
        label: `E${i}`,
        status: 'current' as const,
        tags: [],
        links: [],
      })),
    ],
  }
}

const deprecations = (count: number): DriftOperation[] =>
  Array.from({ length: count }, (_, i) => ({
    op: 'deprecate_element',
    key: `e${String(i).padStart(2, '0')}`,
    evidence: [],
  }))

test.group('storableChanges', () => {
  test('a domain whose raw name looks like a secret is left out, with all it derives', ({
    assert,
  }) => {
    const secret = `sk-proj-${'A1b2'.repeat(10)}`
    // What the drift derives from it no longer looks like a secret on its own.
    const operations: DriftOperation[] = [
      ...pair('sk_proj_A1b2', secret, `Sk proj ${'A1b2'.repeat(10)}`),
      ...pair('orders'),
      {
        op: 'create_relation',
        fromKey: 'sk_proj_A1b2',
        toKey: 'orders',
        label: 'Uses',
        evidence: [],
      },
    ]

    assert.deepEqual(kept(MODEL, operations), ['create_element:orders', 'link_code:orders'])
  })

  test('a secret in a raw path too long to be shown as evidence is caught all the same', ({
    assert,
  }) => {
    const secret = `ghp_${'a'.repeat(300)}`
    const operations = pair('ghp_aaaa', secret, `Ghp ${'a'.repeat(190)}`)

    assert.deepEqual(storableChanges(MODEL, operations), { changes: [], truncated: 0 })
  })

  test('new domains take half the batch at most, pairs whole, and the other kinds the rest', ({
    assert,
  }) => {
    const model = withElements(30)
    const operations = [...pairs(30), ...deprecations(30)]

    const result = storableChanges(model, operations)
    const ops = opsOf(result.changes)

    // 12 pairs (24 operations: a 13th would pass 25), then 26 deprecations fill the batch.
    assert.lengthOf(ops, 50)
    assert.equal(ops.filter((op) => op.startsWith('create_element')).length, 12)
    assert.equal(ops.at(23), 'link_code:d11')
    assert.equal(ops.at(-1), 'deprecate_element:e25')
    // 18 pairs and 4 deprecations left out.
    assert.equal(result.truncated, 40)
  })

  test('a deprecation is never starved by new domains', ({ assert }) => {
    const model = withElements(1)
    const operations = [...pairs(25), ...deprecations(1)]

    const ops = kept(model, operations)

    assert.equal(ops.at(-1), 'deprecate_element:e00')
  })

  test('domains screened out for a secret do not fill the window', ({ assert }) => {
    const secrets = Array.from({ length: 20 }, (_, i) =>
      pair(`s${String(i).padStart(2, '0')}`, `sk-proj-${'A1b2'.repeat(8)}${i}`, `S${i}`),
    ).flat()
    const operations = [...secrets, ...pairs(20)]

    const ops = kept(MODEL, operations)

    assert.equal(ops.filter((op) => op.startsWith('create_element:d')).length, 12)
    assert.isFalse(ops.some((op) => op.includes(':s')))
  })

  test('a pair one half of which is refused goes whole', ({ assert }) => {
    const [create, link] = pair('broken') as [DriftOperation, DriftOperation]
    const operations = [create, { ...link, codeKeyPattern: '' }, ...pair('orders')]

    assert.deepEqual(kept(MODEL, operations), ['create_element:orders', 'link_code:orders'])
  })
})
