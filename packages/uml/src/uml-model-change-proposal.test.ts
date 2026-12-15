import { describe, expect, it } from 'vitest'
import {
  type ArchitectureModel,
  applyChange,
  type C4Diagram,
  checkProposal,
  MODEL_CHANGE_LIMITS,
  type ModelChange,
  type ModelElement,
  type UmlSpec,
} from './index.ts'

const element = (
  key: string,
  kind: ModelElement['kind'],
  extra: Partial<ModelElement> = {},
): ModelElement => ({ key, kind, label: key, status: 'current', tags: [], links: [], ...extra })

const SHOP: ArchitectureModel = {
  elements: [
    element('shop', 'system'),
    element('api', 'container', { parentKey: 'shop' }),
    element('stripe', 'system', { external: true }),
  ],
  relations: [],
}

const API_COMPONENTS: C4Diagram = {
  kind: 'c4',
  level: 'component',
  elements: [],
  boundaries: [{ id: 'api', label: 'API', kind: 'container' }],
  relations: [],
}
const views = new Map<number, UmlSpec>([[7, API_COMPONENTS]])

const GHP = `ghp_${'Z9y8'.repeat(9)}`

const EXIT_CRITERION = {
  summary: 'Payments with Stripe',
  changes: [
    {
      op: 'create_element',
      key: 'payments',
      kind: 'component',
      parentKey: 'api',
      label: 'Payments',
    },
    { op: 'create_relation', fromKey: 'payments', toKey: 'stripe' },
    { op: 'add_to_view', viewId: 7, key: 'payments' },
  ],
}

describe('checkProposal', () => {
  it('reads, checks and gives back the batch of the exit criterion', () => {
    const result = checkProposal(SHOP, EXIT_CRITERION, { origin: 'agent', views })
    expect(result.problems).toEqual([])
    expect(result.batch?.summary).toBe('Payments with Stripe')
    expect(result.batch?.changes[1]).toEqual({
      op: 'create_relation',
      fromKey: 'payments',
      toKey: 'stripe',
      label: '',
    })
    expect(result.check?.order).toEqual([0, 1, 2])
    expect(result.check?.model.elements.map((e) => e.key)).toContain('payments')
  })

  it('refuses a secret before any other rule, and repeats it nowhere', () => {
    const inputs = [
      // A relation whose ends are missing: its message would name the label.
      {
        summary: 'S',
        changes: [{ op: 'remove_relation', fromKey: 'ghost', toKey: 'stripe', label: GHP }],
      },
      // An unknown field that holds the secret, and an unknown field named by it.
      { summary: 'S', changes: [{ op: 'deprecate_element', key: 'api', note: GHP }] },
      { summary: 'S', changes: [{ op: 'deprecate_element', key: 'api', [GHP]: 1 }] },
      // An operation that is none, next to a secret in the summary.
      { summary: `Token ${GHP}`, changes: [{ op: 'delete_element', key: 'api' }] },
    ]
    for (const input of inputs) {
      const result = checkProposal(SHOP, input, { origin: 'agent' })
      expect(result.problems.map((p) => p.code)).toEqual(['secret_like'])
      expect(result.batch).toBeNull()
      expect(result.check).toBeNull()
      expect(JSON.stringify(result)).not.toContain(GHP)
      expect(JSON.stringify(result)).not.toContain(GHP.slice(4, 20))
    }
    const named = checkProposal(SHOP, inputs[2], { origin: 'agent' })
    expect(named.problems[0]?.message).toMatch(/^changes\[0\] \(a field name\) holds/)
    expect(named.problems[0]?.index).toBe(0)
  })

  it('refuses what the schema refuses, change by change, without repeating a field name it does not know', () => {
    const result = checkProposal(
      SHOP,
      {
        summary: '   ',
        changes: [
          { op: 'create_element', key: 'p', kind: 'system', label: 'P', owner: 'me' },
          { op: 'deprecate_element', key: 'api' },
          { op: 'update_element', key: 'api', kind: 'system' },
          { op: 'add_to_view', viewId: 2 ** 40, key: 'api', 'odd\u202Efield': 1 },
        ],
      },
      { origin: 'agent' },
    )
    expect(result.batch).toBeNull()
    expect(result.check).toBeNull()
    expect(result.problems.map((p) => [p.index ?? null, p.code])).toEqual([
      [null, 'invalid_change'],
      [0, 'invalid_change'],
      [2, 'invalid_change'],
      [2, 'invalid_change'],
      [3, 'invalid_change'],
      [3, 'invalid_change'],
    ])
    const messages = result.problems.map((p) => p.message)
    expect(messages[1]).toBe(
      'changes[0]: unknown field owner: send only the fields of its operation.',
    )
    expect(messages.slice(2, 4).sort()).toEqual([
      'changes[2]: Send at least one field to change.',
      'changes[2]: unknown field kind: send only the fields of its operation.',
    ])
    expect(messages.join('\n')).not.toContain('\u202E')
    expect(messages.join('\n')).toContain('changes[3]: unknown field <field>')
  })

  it('names an operation an agent cannot send', () => {
    const input = {
      summary: 'Link',
      changes: [
        { op: 'deprecate_element', key: 'api' },
        { op: 'link_code', key: 'api', codeKeyPattern: 'app:apps/api', match: 'exact' },
      ],
    }
    const agent = checkProposal(SHOP, input, { origin: 'agent' })
    expect(agent.problems).toEqual([
      {
        code: 'op_not_allowed',
        index: 1,
        message:
          'changes[1] (link_code): an agent cannot link an element to code: the owner does, from the element’s sheet.',
      },
    ])
    expect(checkProposal(SHOP, input, { origin: 'code' }).problems).toEqual([])
  })

  it('refuses an input that is not a batch, and bounds what it reports', () => {
    for (const input of [null, 'payments', [], 42])
      expect(checkProposal(SHOP, input, { origin: 'agent' }).problems.map((p) => p.code)).toEqual([
        'invalid_change',
      ])
    const many = {
      summary: 'Many',
      changes: Array.from({ length: MODEL_CHANGE_LIMITS.changesPerBatch }, () => ({
        op: 'nothing',
      })),
    }
    const result = checkProposal(SHOP, many, { origin: 'agent' })
    expect(result.problems).toHaveLength(MODEL_CHANGE_LIMITS.problems)
    expect(result.problems.at(-1)?.message).toMatch(/^And \d+ more problems\.$/)
  })

  it('refuses a string far past its bound quickly, and repeats none of it', () => {
    const huge = `${'a'.repeat(1_000_000)}://user:${'b'.repeat(10)}`
    const input = {
      summary: 'S',
      changes: [{ op: 'create_element', key: 'p', kind: 'system', label: 'P', description: huge }],
    }
    const start = performance.now()
    const result = checkProposal(SHOP, input, { origin: 'agent' })
    expect(performance.now() - start).toBeLessThan(500)
    expect(result.problems.map((p) => [p.index, p.code])).toEqual([[0, 'invalid_change']])
    expect(result.problems[0]?.message.length).toBeLessThan(200)
  })

  it('returns the problems of checkChangeSet for a batch that reads', () => {
    const input = { summary: 'S', changes: [{ op: 'deprecate_element', key: 'ghost' }] }
    const result = checkProposal(SHOP, input, { origin: 'agent' })
    expect(result.problems.map((p) => p.code)).toEqual(['element_missing'])
    expect(result.batch).not.toBeNull()
    expect(result.check?.problems).toEqual(result.problems)
  })
})

describe('applyChange on a change that skipped the schema', () => {
  it('copies only the fields of an element', () => {
    const change = {
      op: 'create_element',
      key: 'pay',
      kind: 'system',
      label: 'Pay',
      owner: 'someone',
      tags: ['x'],
      rationale: 'r',
    } as unknown as ModelChange
    expect(applyChange(SHOP, change).elements.at(-1)).toEqual(
      element('pay', 'system', { label: 'Pay' }),
    )
  })
})
