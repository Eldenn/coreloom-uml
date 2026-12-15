import { describe, expect, it } from 'vitest'
import {
  type ArchitectureModel,
  type C4Diagram,
  checkChangeSet,
  MODEL_CHANGE_LIMITS,
  MODEL_LIMITS,
  type ModelChange,
  type ModelChangeInput,
  type ModelElement,
  modelChangeSchema,
  orderChanges,
  type UmlSpec,
} from './index.ts'

const element = (
  key: string,
  kind: ModelElement['kind'],
  extra: Partial<ModelElement> = {},
): ModelElement => ({ key, kind, label: key, status: 'current', tags: [], links: [], ...extra })

const SHOP: ArchitectureModel = {
  elements: [
    element('customer', 'person'),
    element('shop', 'system'),
    element('api', 'container', { parentKey: 'shop' }),
    element('orders', 'component', { parentKey: 'api' }),
    element('stripe', 'system', { external: true, label: 'Stripe' }),
  ],
  relations: [{ fromKey: 'customer', toKey: 'api', label: 'Uses' }],
}

const batch = (...inputs: ModelChangeInput[]): ModelChange[] =>
  inputs.map((input) => modelChangeSchema.parse(input))

const codes = (check: ReturnType<typeof checkChangeSet>) =>
  check.problems.map((p) => [p.index ?? null, p.code])

const API_COMPONENTS: C4Diagram = {
  kind: 'c4',
  level: 'component',
  elements: [{ id: 'orders', kind: 'component', label: 'orders', boundary: 'api' }],
  boundaries: [{ id: 'api', label: 'API', kind: 'container' }],
  relations: [],
}
const CONTAINERS: C4Diagram = {
  kind: 'c4',
  level: 'container',
  elements: [{ id: 'api', kind: 'container', label: 'api' }],
  relations: [],
}
const VIEWS = new Map<number, UmlSpec>([
  [7, API_COMPONENTS],
  [8, CONTAINERS],
])

/** The exit criterion's batch: the component, its relation to Stripe, and the view. */
const PAYMENTS = batch(
  { op: 'create_element', key: 'payments', kind: 'component', parentKey: 'api', label: 'Payments' },
  { op: 'create_relation', fromKey: 'payments', toKey: 'stripe', label: 'Charges cards' },
  { op: 'add_to_view', viewId: 7, key: 'payments' },
)

describe('checkChangeSet: the exit criterion', () => {
  it('passes on a model holding api and stripe, and gives the model after the batch', () => {
    const check = checkChangeSet(SHOP, PAYMENTS, { views: VIEWS })
    expect(check.problems).toEqual([])
    expect(check.noOps).toEqual([])
    expect(check.order).toEqual([0, 1, 2])
    expect(check.dependsOn).toEqual([[], [0], [0]])
    expect(check.model.elements.at(-1)?.key).toBe('payments')
    expect(check.model.relations.at(-1)).toEqual({
      fromKey: 'payments',
      toKey: 'stripe',
      label: 'Charges cards',
    })
  })

  it('tells the agent to create stripe in the batch when the model lacks it', () => {
    const model = { ...SHOP, elements: SHOP.elements.filter((e) => e.key !== 'stripe') }
    const check = checkChangeSet(model, PAYMENTS, { views: VIEWS })
    expect(check.problems).toEqual([
      {
        code: 'relation_end_missing',
        index: 1,
        relation: { fromKey: 'payments', toKey: 'stripe', label: 'Charges cards' },
        message:
          'changes[1] (create_relation): stripe does not exist in the model: create it in the batch or read it with get_model.',
      },
    ])
  })

  it('refuses the component in a container view (O1)', () => {
    const [create] = PAYMENTS
    const check = checkChangeSet(
      SHOP,
      [create as ModelChange, ...batch({ op: 'add_to_view', viewId: 8, key: 'payments' })],
      { views: VIEWS },
    )
    expect(codes(check)).toEqual([[1, 'view_level']])
    expect(check.problems[0]?.message).toMatch(
      /^changes\[1\] \(add_to_view\): View 8 is a container view/,
    )
  })

  it('names a view it was not given, and checks only the element without views', () => {
    const missing = batch({ op: 'add_to_view', viewId: 99, key: 'api' })
    expect(codes(checkChangeSet(SHOP, missing, { views: VIEWS }))).toEqual([[0, 'view_missing']])
    expect(codes(checkChangeSet(SHOP, missing))).toEqual([])
    const ghost = batch({ op: 'add_to_view', viewId: 7, key: 'ghost' })
    expect(codes(checkChangeSet(SHOP, ghost))).toEqual([[0, 'element_missing']])
  })
})

describe('checkChangeSet: the model’s rules, through a batch', () => {
  it('lets a container without a parent in', () => {
    const check = checkChangeSet(
      SHOP,
      batch({ op: 'create_element', key: 'worker', kind: 'container', label: 'Worker' }),
    )
    expect(check.problems).toEqual([])
  })

  it('refuses a key the model already holds', () => {
    const check = checkChangeSet(
      SHOP,
      batch({ op: 'create_element', key: 'api', kind: 'system', label: 'Another API' }),
    )
    expect(check.problems).toEqual([
      {
        code: 'duplicate_key',
        index: 0,
        key: 'api',
        message:
          'changes[0] (create_element): api already exists in the model: change it with update_element, or pick another key.',
      },
    ])
  })

  it('refuses a parent of the wrong kind', () => {
    const check = checkChangeSet(
      SHOP,
      batch({ op: 'create_element', key: 'pay', kind: 'component', parentKey: 'shop', label: 'P' }),
    )
    expect(check.problems).toEqual([
      {
        code: 'parent_kind',
        index: 0,
        key: 'pay',
        message:
          'changes[0] (create_element): Element pay: the parent of a component must be a container, not a system.',
      },
    ])
  })

  it('refuses a parent that is not in the model', () => {
    const check = checkChangeSet(
      SHOP,
      batch({ op: 'update_element', key: 'orders', parentKey: 'billing' }),
    )
    expect(check.problems).toEqual([
      {
        code: 'parent_missing',
        index: 0,
        key: 'orders',
        message:
          'changes[0] (update_element): billing does not exist in the model: create it in the batch or read it with get_model.',
      },
    ])
  })

  it('refuses an element that becomes its own ancestor', () => {
    const check = checkChangeSet(
      SHOP,
      batch({ op: 'update_element', key: 'shop', parentKey: 'api' }),
    )
    // api, untouched, is in the cycle too: it is named with the change that moved its parent.
    expect(check.problems.map((p) => [p.index, p.code, p.key])).toEqual([
      [0, 'parent_cycle', 'api'],
      [0, 'parent_kind', 'shop'],
      [0, 'parent_cycle', 'shop'],
    ])
  })

  it('names the change that broke an element it does not touch', () => {
    // The cycle test above: api, untouched, is named with the change that moved its parent. A
    // kind change, the other way to break a child, is no operation (`update_element` has no kind).
    const check = checkChangeSet(
      SHOP,
      batch({ op: 'update_element', key: 'shop', parentKey: 'api' }),
    )
    expect(check.problems[0]).toMatchObject({ code: 'parent_cycle', index: 0, key: 'api' })
  })

  it('refuses a relation the model already holds, and one it lacks', () => {
    const duplicate = batch({
      op: 'create_relation',
      fromKey: 'customer',
      toKey: 'api',
      label: 'Uses',
      technology: 'HTTPS',
    })
    expect(checkChangeSet(SHOP, duplicate).problems).toEqual([
      {
        code: 'duplicate_relation',
        index: 0,
        relation: { fromKey: 'customer', toKey: 'api', label: 'Uses' },
        message:
          'changes[0] (create_relation): the model already holds customer -> api "Uses": change it with update_relation.',
      },
    ])
    const missing = batch({
      op: 'remove_relation',
      fromKey: 'customer',
      toKey: 'api',
      label: 'Buys',
    })
    expect(checkChangeSet(SHOP, missing).problems).toEqual([
      {
        code: 'relation_missing',
        index: 0,
        relation: { fromKey: 'customer', toKey: 'api', label: 'Buys' },
        message:
          'changes[0] (remove_relation): the model holds no relation customer -> api "Buys": read the relations with get_model.',
      },
    ])
  })

  it('refuses an update or a deprecation of an element the model lacks', () => {
    const check = checkChangeSet(
      SHOP,
      batch(
        { op: 'deprecate_element', key: 'ghost' },
        { op: 'update_element', key: 'nope', label: 'N' },
      ),
    )
    expect(codes(check)).toEqual([
      [0, 'element_missing'],
      [1, 'element_missing'],
    ])
  })

  it('refuses a batch that would take the model past its size', () => {
    const big: ArchitectureModel = {
      elements: Array.from({ length: MODEL_LIMITS.elements }, (_, i) => element(`e${i}`, 'system')),
      relations: [],
    }
    const create = batch({
      op: 'create_element',
      key: 'one_more',
      kind: 'system',
      label: 'One more',
    })
    expect(codes(checkChangeSet(big, create))).toEqual([[null, 'invalid_value']])
    expect(codes(checkChangeSet(big, batch({ op: 'deprecate_element', key: 'e1' })))).toEqual([])
    const over = { ...big, elements: [...big.elements, element('extra', 'system')] }
    expect(codes(checkChangeSet(over, create))).toEqual([[null, 'invalid_value']])
    expect(codes(checkChangeSet(over, batch({ op: 'deprecate_element', key: 'e1' })))).toEqual([])
  })

  it('leaves out what the model already broke before the batch', () => {
    const broken = {
      ...SHOP,
      elements: [...SHOP.elements, element('lost', 'component', { parentKey: 'nowhere' })],
    }
    expect(codes(checkChangeSet(broken, batch({ op: 'deprecate_element', key: 'api' })))).toEqual(
      [],
    )
  })
})

describe('checkChangeSet: the batch’s own rules', () => {
  it('refuses an empty batch and one past the bound', () => {
    expect(codes(checkChangeSet(SHOP, []))).toEqual([[null, 'empty_batch']])
    const many = Array.from({ length: MODEL_CHANGE_LIMITS.changesPerBatch + 1 }, () =>
      modelChangeSchema.parse({ op: 'deprecate_element', key: 'api' }),
    )
    expect(codes(checkChangeSet(SHOP, many))).toEqual([[null, 'too_many_changes']])
  })

  it('reports no-ops, and a batch of only no-ops as empty', () => {
    const noOps = batch(
      { op: 'update_element', key: 'api', parentKey: 'shop' },
      { op: 'create_element', key: 'stripe', kind: 'system', label: 'Stripe', external: true },
      { op: 'add_to_view', viewId: 8, key: 'api' },
    )
    const check = checkChangeSet(SHOP, noOps, { views: VIEWS })
    expect(check.noOps).toEqual([0, 1, 2])
    expect(check.problems).toEqual([
      {
        code: 'empty_batch',
        message: 'Every change of the batch is already in the model: there is nothing to propose.',
      },
    ])
    const mixed = checkChangeSet(SHOP, [
      ...noOps,
      ...batch({ op: 'deprecate_element', key: 'api' }),
    ])
    expect(mixed.noOps).toEqual([0, 1])
    expect(mixed.problems).toEqual([])
  })

  it('sees a change made a no-op by one before it in the batch', () => {
    const check = checkChangeSet(
      SHOP,
      batch(
        { op: 'create_element', key: 'pay', kind: 'container', label: 'Pay' },
        { op: 'update_element', key: 'pay', label: 'Pay' },
      ),
    )
    expect(check.noOps).toEqual([1])
    expect(check.problems).toEqual([])
  })

  it('keeps code links to the drift', () => {
    const link = batch({
      op: 'link_code',
      key: 'api',
      codeKeyPattern: 'app:apps/api',
      match: 'exact',
    })
    expect(codes(checkChangeSet(SHOP, link, { origin: 'agent' }))).toEqual([[0, 'op_not_allowed']])
    expect(codes(checkChangeSet(SHOP, link))).toEqual([[0, 'op_not_allowed']])
    expect(codes(checkChangeSet(SHOP, link, { origin: 'code' }))).toEqual([])
    const ghost = batch({ op: 'link_code', key: 'ghost', codeKeyPattern: 'app:x', match: 'exact' })
    expect(codes(checkChangeSet(SHOP, ghost, { origin: 'code' }))).toEqual([[0, 'element_missing']])
  })

  it('refuses the same operation twice', () => {
    const check = checkChangeSet(
      SHOP,
      batch(
        { op: 'create_element', key: 'pay', kind: 'container', label: 'Pay' },
        { op: 'create_element', key: 'pay', kind: 'container', label: 'Payments' },
      ),
    )
    expect(check.problems).toEqual([
      {
        code: 'duplicate_change',
        index: 1,
        key: 'pay',
        message: 'changes[1] (create_element): it repeats changes[0]: send it once.',
      },
    ])
  })

  it('never brings a deprecated element back, but lets a planned one become current', () => {
    const deprecated = {
      ...SHOP,
      elements: SHOP.elements.map((e) =>
        e.key === 'stripe' ? { ...e, status: 'deprecated' as const } : e,
      ),
    }
    for (const status of ['current', 'planned'] as const) {
      const check = checkChangeSet(
        deprecated,
        batch({ op: 'update_element', key: 'stripe', status }),
      )
      expect(check.problems).toEqual([
        {
          code: 'element_deprecated',
          index: 0,
          key: 'stripe',
          message:
            'changes[0] (update_element): stripe is deprecated: only the owner brings it back, from its sheet. Leave its status out, or propose another element.',
        },
      ])
    }
    const texts = batch({ op: 'update_element', key: 'stripe', description: 'Old payments.' })
    expect(checkChangeSet(deprecated, texts).problems).toEqual([])
    const inBatch = batch(
      { op: 'deprecate_element', key: 'api' },
      { op: 'update_element', key: 'api', status: 'current' },
    )
    expect(codes(checkChangeSet(SHOP, inBatch))).toEqual([[1, 'element_deprecated']])
    const planned = {
      ...SHOP,
      elements: SHOP.elements.map((e) =>
        e.key === 'api' ? { ...e, status: 'planned' as const } : e,
      ),
    }
    const live = batch({ op: 'update_element', key: 'api', status: 'current' })
    expect(checkChangeSet(planned, live).problems).toEqual([])
  })

  it('checks a view operation again on the model the whole batch leaves', () => {
    const orphan: ArchitectureModel = {
      ...SHOP,
      elements: [
        ...SHOP.elements,
        element('loose', 'component'),
        element('web', 'container', { parentKey: 'shop' }),
      ],
    }
    const webComponents: C4Diagram = {
      kind: 'c4',
      level: 'component',
      elements: [],
      boundaries: [{ id: 'web', label: 'Web', kind: 'container' }],
      relations: [],
    }
    const views = new Map<number, UmlSpec>([...VIEWS, [9, webComponents]])
    // A component without a container fits any component view; given api as its parent after,
    // it no longer fits the web's.
    const adopted = batch(
      { op: 'add_to_view', viewId: 9, key: 'loose' },
      { op: 'update_element', key: 'loose', parentKey: 'api' },
    )
    expect(checkChangeSet(orphan, adopted, { views }).problems).toEqual([
      {
        code: 'view_parent',
        index: 0,
        key: 'loose',
        viewId: 9,
        message:
          'changes[0] (add_to_view): after the whole batch, View 9 does not draw api, the container of loose: add it to a component view of api.',
      },
    ])
    // Added to the api's components, then moved to the web.
    const moved = batch(
      { op: 'add_to_view', viewId: 7, key: 'orders' },
      { op: 'update_element', key: 'orders', parentKey: 'web' },
    )
    const unlinked = new Map<number, UmlSpec>([...views, [7, { ...API_COMPONENTS, elements: [] }]])
    expect(codes(checkChangeSet(orphan, moved, { views: unlinked }))).toEqual([[0, 'view_parent']])
    // The same changes in the other order are refused once, at the view operation.
    const reversed = batch(
      { op: 'update_element', key: 'orders', parentKey: 'web' },
      { op: 'add_to_view', viewId: 7, key: 'orders' },
    )
    expect(codes(checkChangeSet(orphan, reversed, { views: unlinked }))).toEqual([
      [1, 'view_parent'],
    ])
  })

  it('checks an added component against the view the whole batch leaves', () => {
    // The batch takes the container's boundary out of the view after adding the component in it.
    const changes = batch(
      { op: 'create_element', key: 'payments', kind: 'component', parentKey: 'api', label: 'P' },
      { op: 'add_to_view', viewId: 7, key: 'payments' },
      { op: 'remove_from_view', viewId: 7, key: 'api' },
    )
    expect(checkChangeSet(SHOP, changes, { views: VIEWS }).problems).toEqual([
      {
        code: 'view_parent',
        index: 1,
        key: 'payments',
        viewId: 7,
        message:
          'changes[1] (add_to_view): after the whole batch, View 7 does not draw api, the container of payments: add it to a component view of api.',
      },
    ])
    // Taking out a boundary with no component added to it stays allowed.
    const alone = batch({ op: 'remove_from_view', viewId: 7, key: 'api' })
    expect(checkChangeSet(SHOP, alone, { views: VIEWS }).problems).toEqual([])
  })

  it('takes two updates of the same element that send different fields', () => {
    const check = checkChangeSet(
      SHOP,
      batch(
        { op: 'update_element', key: 'api', description: 'Takes orders.' },
        { op: 'update_element', key: 'api', technology: 'Go' },
      ),
    )
    expect(check.problems).toEqual([])
  })

  it('refuses a new key that differs from another only by case', () => {
    const check = checkChangeSet(
      SHOP,
      batch(
        { op: 'create_element', key: 'API', kind: 'container', label: 'API' },
        { op: 'create_element', key: 'pay', kind: 'container', label: 'Pay' },
        { op: 'create_element', key: 'Pay', kind: 'container', label: 'Pay' },
      ),
    )
    expect(check.problems).toEqual([
      {
        code: 'key_case',
        index: 0,
        key: 'API',
        message:
          'changes[0] (create_element): API differs from api only by case: use api, or pick another key.',
      },
      expect.objectContaining({ code: 'key_case', index: 2, key: 'Pay' }),
    ])
  })

  it('refuses changes that each need the other first', () => {
    const check = checkChangeSet(
      SHOP,
      batch(
        { op: 'create_element', key: 'a', kind: 'container', parentKey: 'b', label: 'A' },
        { op: 'create_element', key: 'b', kind: 'container', parentKey: 'a', label: 'B' },
      ),
    )
    expect(codes(check).filter(([, code]) => code === 'dependency_cycle')).toEqual([
      [0, 'dependency_cycle'],
      [1, 'dependency_cycle'],
    ])
    expect(check.problems[0]?.message).toBe(
      'changes[0] (create_element): changes[0], changes[1] each need another of them first: break the cycle.',
    )
  })
})

describe('orderChanges', () => {
  it('puts a creation before what depends on it, the rest in the order sent', () => {
    const changes = batch(
      { op: 'add_to_view', viewId: 7, key: 'payments' },
      { op: 'deprecate_element', key: 'orders' },
      { op: 'create_relation', fromKey: 'payments', toKey: 'stripe' },
      { op: 'update_relation', fromKey: 'payments', toKey: 'stripe', technology: 'HTTPS' },
      { op: 'create_element', key: 'payments', kind: 'component', parentKey: 'api', label: 'P' },
    )
    expect(orderChanges(changes)).toEqual({
      ok: true,
      order: [1, 4, 0, 2, 3],
      dependsOn: [[4], [], [4], [2, 4], []],
    })
  })

  it('refuses a cycle and names the changes in it only', () => {
    const changes = batch(
      { op: 'create_element', key: 'a', kind: 'container', parentKey: 'b', label: 'A' },
      { op: 'create_element', key: 'b', kind: 'container', parentKey: 'a', label: 'B' },
      { op: 'add_to_view', viewId: 1, key: 'a' },
      { op: 'deprecate_element', key: 'orders' },
    )
    expect(orderChanges(changes)).toEqual({
      ok: false,
      cycle: [0, 1],
      dependsOn: [[1], [0], [0], []],
    })
  })
})
