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

    assert.deepEqual(opsOf(storableChanges(MODEL, operations)), [
      'create_element:orders',
      'link_code:orders',
    ])
  })

  test('a secret in a raw path too long to be shown as evidence is caught all the same', ({
    assert,
  }) => {
    const secret = `ghp_${'a'.repeat(300)}`
    const operations = pair('ghp_aaaa', secret, `Ghp ${'a'.repeat(190)}`)

    assert.deepEqual(storableChanges(MODEL, operations), [])
  })

  test('the cut at a batch never separates a creation from its link', ({ assert }) => {
    const operations = [
      { op: 'deprecate_element', key: 'api', evidence: [] } as DriftOperation,
      ...Array.from({ length: 30 }, (_, i) => pair(`d${String(i).padStart(2, '0')}`)).flat(),
    ]

    const kept = opsOf(storableChanges(MODEL, operations))

    // One deprecation and 24 pairs fill 49 places: the 25th pair does not fit whole.
    assert.lengthOf(kept, 49)
    assert.equal(kept.at(-1), 'link_code:d23')
  })

  test('a pair one half of which is refused goes whole', ({ assert }) => {
    const [create, link] = pair('broken') as [DriftOperation, DriftOperation]
    const operations = [create, { ...link, codeKeyPattern: '' }, ...pair('orders')]

    assert.deepEqual(opsOf(storableChanges(MODEL, operations)), [
      'create_element:orders',
      'link_code:orders',
    ])
  })
})
