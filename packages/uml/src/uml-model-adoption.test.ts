import { describe, expect, it } from 'vitest'
import {
  type AdoptionArchitectureInput,
  type ArchitectureModel,
  adoptionPlan,
  type C4Diagram,
  type ModelElement,
  type SequenceDiagram,
} from './index.ts'

const element = (
  key: string,
  kind: ModelElement['kind'],
  extra: Partial<ModelElement> = {},
): ModelElement => ({ key, kind, label: key, status: 'current', tags: [], links: [], ...extra })

const EMPTY: ArchitectureModel = { elements: [], relations: [] }

const c4 = (
  elements: C4Diagram['elements'],
  relations: C4Diagram['relations'] = [],
  boundaries?: C4Diagram['boundaries'],
): C4Diagram => ({
  kind: 'c4',
  level: 'container',
  elements,
  relations,
  ...(boundaries ? { boundaries } : {}),
})

const architecture = (
  architectureId: string,
  views: [string, C4Diagram | SequenceDiagram | null][],
): AdoptionArchitectureInput => ({
  architectureId,
  architectureTitle: `Architecture ${architectureId}`,
  views: views.map(([diagramId, content]) => ({ diagramId, title: `View ${diagramId}`, content })),
})

const ref = (architectureId: string, diagramId: string) => ({
  architectureId,
  architectureTitle: `Architecture ${architectureId}`,
  diagramId,
  title: `View ${diagramId}`,
})

describe('adoptionPlan', () => {
  it('reports one id named "API" in one architecture and "Payments API" in another as a collision', () => {
    const plan = adoptionPlan({
      model: EMPTY,
      architectures: [
        architecture('a', [['a1', c4([{ id: 'api', kind: 'container', label: 'API' }])]]),
        architecture('b', [['b1', c4([{ id: 'api', kind: 'container', label: 'Payments API' }])]]),
      ],
    })
    expect(plan.collisions).toEqual([
      {
        key: 'api',
        fields: ['label'],
        variants: [
          { kind: 'container', label: 'API', inModel: false, views: [ref('a', 'a1')] },
          { kind: 'container', label: 'Payments API', inModel: false, views: [ref('b', 'b1')] },
        ],
      },
    ])
    expect(plan.elements).toEqual([])
  })

  it('groups one id drawn the same way in several views into one proposed element', () => {
    const plan = adoptionPlan({
      model: EMPTY,
      architectures: [
        architecture('a', [
          [
            'a1',
            c4(
              [{ id: 'api', kind: 'container', label: 'API', boundary: 'inner' }],
              [],
              [
                { id: 'shop', label: 'Shop', kind: 'system' },
                { id: 'inner', label: 'Inner', kind: 'boundary', parent: 'shop' },
              ],
            ),
          ],
          ['a2', c4([{ id: 'api', kind: 'container', label: 'API', technology: 'Go' }])],
        ]),
        architecture('b', [
          ['b1', c4([{ id: 'api', kind: 'container', label: 'API', technology: 'Rust' }])],
        ]),
      ],
    })
    expect(plan.collisions).toEqual([])
    expect(plan.elements).toEqual([
      {
        key: 'api',
        kind: 'container',
        label: 'API',
        technology: 'Go',
        parentKey: 'shop',
        inModel: false,
        views: [ref('a', 'a1'), ref('a', 'a2'), ref('b', 'b1')],
      },
      { key: 'shop', kind: 'system', label: 'Shop', inModel: false, views: [ref('a', 'a1')] },
    ])
  })

  it('names an unlabelled box after its id and keeps every drawn attribute', () => {
    const plan = adoptionPlan({
      model: EMPTY,
      architectures: [
        architecture('a', [
          [
            'a1',
            c4([
              {
                id: 'db',
                kind: 'container',
                label: '',
                description: 'Orders',
                external: true,
                shape: 'database',
              },
            ]),
          ],
        ]),
      ],
    })
    expect(plan.elements).toEqual([
      {
        key: 'db',
        kind: 'container',
        label: 'db',
        description: 'Orders',
        external: true,
        shape: 'database',
        inModel: false,
        views: [ref('a', 'a1')],
      },
    ])
  })

  it('gives no parent from a frame of a kind the element cannot sit in', () => {
    const plan = adoptionPlan({
      model: EMPTY,
      architectures: [
        architecture('a', [
          [
            'a1',
            c4(
              [{ id: 'orders', kind: 'component', label: 'Orders', boundary: 'shop' }],
              [],
              [{ id: 'shop', label: 'Shop', kind: 'system' }],
            ),
          ],
        ]),
      ],
    })
    expect(plan.elements.find((e) => e.key === 'orders')?.parentKey).toBeUndefined()
  })

  it('links to a model element drawn with its kind and label, with the model attributes', () => {
    const model: ArchitectureModel = {
      elements: [element('api', 'container', { label: 'API', technology: 'Go' })],
      relations: [],
    }
    const plan = adoptionPlan({
      model,
      architectures: [
        architecture('a', [['a1', c4([{ id: 'api', kind: 'container', label: 'API' }])]]),
      ],
    })
    expect(plan.collisions).toEqual([])
    expect(plan.elements).toEqual([
      {
        key: 'api',
        kind: 'container',
        label: 'API',
        technology: 'Go',
        inModel: true,
        views: [ref('a', 'a1')],
      },
    ])
  })

  it('reports a kind or a label other than the model element of that key', () => {
    const model: ArchitectureModel = {
      elements: [element('db', 'container', { label: 'Database' }), element('api', 'container')],
      relations: [],
    }
    const plan = adoptionPlan({
      model,
      architectures: [
        architecture('a', [
          [
            'a1',
            c4([
              { id: 'db', kind: 'system', label: 'Database' },
              { id: 'api', kind: 'container', label: 'Shop API' },
            ]),
          ],
        ]),
      ],
    })
    expect(plan.elements).toEqual([])
    expect(plan.collisions).toEqual([
      {
        key: 'api',
        fields: ['label'],
        variants: [
          { kind: 'container', label: 'api', inModel: true, views: [] },
          { kind: 'container', label: 'Shop API', inModel: false, views: [ref('a', 'a1')] },
        ],
      },
      {
        key: 'db',
        fields: ['kind'],
        variants: [
          { kind: 'container', label: 'Database', inModel: true, views: [] },
          { kind: 'system', label: 'Database', inModel: false, views: [ref('a', 'a1')] },
        ],
      },
    ])
  })

  it('lists the ids that cannot be keys with where they are, and drops their relations', () => {
    const plan = adoptionPlan({
      model: EMPTY,
      architectures: [
        architecture('a', [
          [
            'a1',
            c4(
              [
                { id: 'my-api', kind: 'container', label: 'API' },
                { id: 'title', kind: 'container', label: 'Title' },
                { id: 'web', kind: 'container', label: 'Web' },
              ],
              [{ from: 'web', to: 'my-api', label: 'Calls' }],
            ),
          ],
          ['a2', c4([{ id: 'my-api', kind: 'container', label: 'API' }])],
        ]),
      ],
    })
    expect(plan.invalidIds).toEqual([
      { id: 'my-api', views: [ref('a', 'a1'), ref('a', 'a2')] },
      { id: 'title', views: [ref('a', 'a1')] },
    ])
    expect(plan.elements.map((e) => e.key)).toEqual(['web'])
    expect(plan.relations).toEqual([])
  })

  it('proposes relations between adopted elements, never one touching a collision', () => {
    const model: ArchitectureModel = {
      elements: [element('db', 'container')],
      relations: [{ fromKey: 'api', toKey: 'db', label: 'Reads' }],
    }
    const plan = adoptionPlan({
      model,
      architectures: [
        architecture('a', [
          [
            'a1',
            c4(
              [
                { id: 'api', kind: 'container', label: 'API' },
                { id: 'db', kind: 'container', label: 'db' },
                { id: 'mail', kind: 'system', label: 'Mail' },
              ],
              [
                { from: 'api', to: 'db', label: 'Reads' },
                { from: 'api', to: 'mail', label: 'Sends', technology: 'SMTP' },
                { from: 'api', to: 'mail', label: 'Sends' },
              ],
            ),
          ],
          ['a2', c4([{ id: 'mail', kind: 'container', label: 'Mail' }])],
        ]),
        architecture('b', [
          [
            'b1',
            c4(
              [
                { id: 'api', kind: 'container', label: 'API' },
                { id: 'db', kind: 'container', label: 'db' },
              ],
              [{ from: 'api', to: 'db', label: 'Writes', technology: 'SQL' }],
            ),
          ],
        ]),
      ],
    })
    expect(plan.collisions.map((c) => c.key)).toEqual(['mail'])
    expect(plan.relations).toEqual([
      { fromKey: 'api', toKey: 'db', label: 'Reads', inModel: true, views: [ref('a', 'a1')] },
      {
        fromKey: 'api',
        toKey: 'db',
        label: 'Writes',
        technology: 'SQL',
        inModel: false,
        views: [ref('b', 'b1')],
      },
    ])
  })

  it('lists the sequence participants whose id is a key of the model, of the plan or in collision', () => {
    const model: ArchitectureModel = {
      elements: [element('payments', 'system', { label: 'Payments' })],
      relations: [],
    }
    const sequence: SequenceDiagram = {
      kind: 'sequence',
      participants: [
        { id: 'payments', label: 'Pay' },
        { id: 'api' },
        { id: 'shared', label: 'Shared' },
        { id: 'customer', label: 'Customer' },
        { id: 'a.b', label: 'Dotted' },
      ],
      steps: [],
    }
    const plan = adoptionPlan({
      model,
      architectures: [
        architecture('a', [
          [
            'a1',
            c4([
              { id: 'api', kind: 'container', label: 'API' },
              { id: 'shared', kind: 'container', label: 'Shared' },
            ]),
          ],
          ['a2', sequence],
        ]),
        architecture('b', [['b1', c4([{ id: 'shared', kind: 'system', label: 'Shared' }])]]),
      ],
    })
    expect(plan.participants).toEqual([
      { key: 'api', target: 'proposed', labels: [], views: [ref('a', 'a2')] },
      { key: 'payments', target: 'model', labels: ['Pay'], views: [ref('a', 'a2')] },
      { key: 'shared', target: 'collision', labels: ['Shared'], views: [ref('a', 'a2')] },
    ])
  })

  it('lists the views without content and ignores other diagram kinds', () => {
    const plan = adoptionPlan({
      model: EMPTY,
      architectures: [architecture('a', [['a1', null]])],
    })
    expect(plan).toEqual({
      elements: [],
      relations: [],
      collisions: [],
      differences: [],
      invalidIds: [],
      participants: [],
      unreadableViews: [ref('a', 'a1')],
    })
  })

  it('gives the same plan whatever the order of the architectures and their views', () => {
    const architectures = [
      architecture('a', [
        ['a2', c4([{ id: 'api', kind: 'container', label: 'API', technology: 'Go' }])],
        [
          'a1',
          c4(
            [
              { id: 'api', kind: 'container', label: 'API', technology: 'Rust' },
              { id: 'db', kind: 'container', label: 'DB' },
              { id: 'x y', kind: 'container', label: 'Bad' },
            ],
            [{ from: 'api', to: 'db', label: 'Reads' }],
          ),
        ],
      ]),
      architecture('b', [
        ['b1', c4([{ id: 'db', kind: 'container', label: 'Database' }])],
        ['b2', { kind: 'sequence', participants: [{ id: 'api', label: 'Api' }], steps: [] }],
      ]),
    ]
    const forward = adoptionPlan({ model: EMPTY, architectures })
    const backward = adoptionPlan({
      model: EMPTY,
      architectures: [...architectures]
        .reverse()
        .map((a) => ({ ...a, views: [...a.views].reverse() })),
    })
    expect(backward).toEqual(forward)
    expect(forward.elements.find((e) => e.key === 'api')?.technology).toBe('Rust')
    expect(forward.collisions.map((c) => c.key)).toEqual(['db'])
    expect(forward.relations).toEqual([])
  })

  it('lists attributes stated differently across views, or other than the model, without blocking', () => {
    const model: ArchitectureModel = {
      elements: [element('db', 'container', { label: 'DB', technology: 'PostgreSQL' })],
      relations: [],
    }
    const plan = adoptionPlan({
      model,
      architectures: [
        architecture('a', [
          [
            'a1',
            c4([
              { id: 'api', kind: 'container', label: 'API', description: 'Serves the shop' },
              { id: 'db', kind: 'container', label: 'DB', technology: 'MySQL' },
            ]),
          ],
          [
            'a2',
            {
              kind: 'sequence',
              participants: [
                { id: 'api', label: 'Backend' },
                { id: 'db', label: 'DB' },
              ],
              steps: [],
            },
          ],
        ]),
        architecture('b', [
          [
            'b1',
            c4([
              { id: 'api', kind: 'container', label: 'API', description: 'Serves orders' },
              { id: 'db', kind: 'container', label: 'DB' },
            ]),
          ],
        ]),
      ],
    })
    expect(plan.collisions).toEqual([])
    expect(plan.differences).toEqual([
      {
        key: 'api',
        field: 'description',
        values: [
          { value: 'Serves the shop', inModel: false, views: [ref('a', 'a1')] },
          { value: 'Serves orders', inModel: false, views: [ref('b', 'b1')] },
        ],
      },
      {
        key: 'api',
        field: 'participantLabel',
        values: [
          { value: 'API', inModel: false, views: [ref('a', 'a1'), ref('b', 'b1')] },
          { value: 'Backend', inModel: false, views: [ref('a', 'a2')] },
        ],
      },
      {
        key: 'db',
        field: 'technology',
        values: [
          { value: 'PostgreSQL', inModel: true, views: [] },
          { value: 'MySQL', inModel: false, views: [ref('a', 'a1')] },
        ],
      },
    ])
    // The new element still takes its first view's value; the model's element keeps its own.
    expect(plan.elements.find((e) => e.key === 'api')?.description).toBe('Serves the shop')
    expect(plan.elements.find((e) => e.key === 'db')?.technology).toBe('PostgreSQL')
  })

  it('lists a view that draws an external model element as internal, a box being internal by default', () => {
    const model: ArchitectureModel = {
      elements: [
        element('stripe', 'system', { label: 'Stripe', external: true }),
        element('api', 'system', { label: 'API' }),
      ],
      relations: [],
    }
    const plan = adoptionPlan({
      model,
      architectures: [
        architecture('a', [
          [
            'a1',
            c4([
              { id: 'stripe', kind: 'system', label: 'Stripe', external: true },
              { id: 'api', kind: 'system', label: 'API' },
            ]),
          ],
          [
            'a2',
            c4([
              { id: 'stripe', kind: 'system', label: 'Stripe' },
              { id: 'api', kind: 'system', label: 'API', external: false },
            ]),
          ],
        ]),
      ],
    })
    expect(plan.differences).toEqual([
      {
        key: 'stripe',
        field: 'external',
        values: [
          { value: true, inModel: true, views: [ref('a', 'a1')] },
          { value: false, inModel: false, views: [ref('a', 'a2')] },
        ],
      },
    ])
  })

  it('lists a view that draws a plain box for a model element with a shape', () => {
    const plan = adoptionPlan({
      model: {
        elements: [element('db', 'container', { label: 'DB', shape: 'database' })],
        relations: [],
      },
      architectures: [
        architecture('a', [
          ['a1', c4([{ id: 'db', kind: 'container', label: 'DB', shape: 'database' }])],
          ['a2', c4([{ id: 'db', kind: 'container', label: 'DB' }])],
        ]),
      ],
    })
    expect(plan.differences).toEqual([
      {
        key: 'db',
        field: 'shape',
        values: [
          { value: 'database', inModel: true, views: [ref('a', 'a1')] },
          { value: 'box', inModel: false, views: [ref('a', 'a2')] },
        ],
      },
    ])
  })

  it('lists no difference for a view that states the plain box of a model element without a shape', () => {
    const plan = adoptionPlan({
      model: { elements: [element('api', 'container', { label: 'API' })], relations: [] },
      architectures: [
        architecture('a', [
          ['a1', c4([{ id: 'api', kind: 'container', label: 'API', shape: 'box' }])],
        ]),
      ],
    })
    expect(plan.differences).toEqual([])
  })

  it('compares only the label of a model element drawn as a frame', () => {
    const plan = adoptionPlan({
      model: {
        elements: [
          element('bank', 'system', { label: 'Bank', external: true, shape: 'database' }),
          element('api', 'container', { label: 'API', parentKey: 'bank' }),
        ],
        relations: [],
      },
      architectures: [
        architecture('a', [
          [
            'a1',
            c4(
              [{ id: 'api', kind: 'container', label: 'API', boundary: 'bank' }],
              [],
              [{ id: 'bank', kind: 'system', label: 'Bank' }],
            ),
          ],
        ]),
      ],
    })
    expect(plan.differences).toEqual([])
  })

  it('compares no attribute of a colliding id, nor a participant of it', () => {
    const plan = adoptionPlan({
      model: EMPTY,
      architectures: [
        architecture('a', [
          ['a1', c4([{ id: 'api', kind: 'container', label: 'API', technology: 'Go' }])],
          ['a2', { kind: 'sequence', participants: [{ id: 'api', label: 'Gateway' }], steps: [] }],
        ]),
        architecture('b', [
          ['b1', c4([{ id: 'api', kind: 'container', label: 'Payments', technology: 'Rust' }])],
        ]),
      ],
    })
    expect(plan.collisions.map((c) => c.key)).toEqual(['api'])
    expect(plan.differences).toEqual([])
  })
})
