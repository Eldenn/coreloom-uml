import { describe, expect, it } from 'vitest'
import {
  type ArchitectureModel,
  applyViewChange,
  type C4Diagram,
  MODEL_VIEW_FIT,
  type ModelChangeInput,
  type ModelElement,
  ModelRemoveError,
  type ModelViewChange,
  type ModelViewFitTable,
  modelChangeSchema,
  type SequenceDiagram,
  type UmlSpec,
  viewChangeProblem,
} from './index.ts'

const element = (
  key: string,
  kind: ModelElement['kind'],
  extra: Partial<ModelElement> = {},
): ModelElement => ({ key, kind, label: key, status: 'current', tags: [], links: [], ...extra })

const MODEL: ArchitectureModel = {
  elements: [
    element('customer', 'person'),
    element('shop', 'system'),
    element('stripe', 'system', { external: true, label: 'Stripe' }),
    element('api', 'container', { parentKey: 'shop' }),
    element('web', 'container', { parentKey: 'shop' }),
    element('payments', 'component', {
      parentKey: 'api',
      label: 'Payments',
      technology: 'TypeScript',
      description: 'Takes payments.',
    }),
    element('loose', 'component'),
  ],
  relations: [],
}

const deepFrozen = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFrozen(inner)
    Object.freeze(value)
  }
  return value
}

const c4 = (level: C4Diagram['level'], extra: Partial<C4Diagram> = {}): C4Diagram =>
  deepFrozen({ kind: 'c4', level, elements: [], relations: [], ...extra })

const API_COMPONENTS = c4('component', {
  elements: [{ id: 'orders', kind: 'component', label: 'Orders', boundary: 'api' }],
  boundaries: [{ id: 'api', label: 'API', kind: 'container' }],
  layout: { orders: { x: 1, y: 2 } },
})
const WEB_COMPONENTS = c4('component', {
  boundaries: [{ id: 'web', label: 'Web', kind: 'container' }],
})
const CONTAINERS = c4('container', {
  elements: [{ id: 'api', kind: 'container', label: 'api', boundary: 'shop' }],
  boundaries: [{ id: 'shop', label: 'Shop', kind: 'system' }],
})
const CONTEXT = c4('context')
const SEQUENCE: SequenceDiagram = deepFrozen({
  kind: 'sequence',
  participants: [{ id: 'customer' }, { id: 'api' }, { id: 'web' }],
  steps: [{ type: 'message', from: 'customer', to: 'api', text: 'Pay', arrow: 'sync' }],
})

const add = (key: string, viewId = 1) =>
  modelChangeSchema.parse({ op: 'add_to_view', viewId, key }) as ModelViewChange
const remove = (key: string, viewId = 1) =>
  modelChangeSchema.parse({
    op: 'remove_from_view',
    viewId,
    key,
  } satisfies ModelChangeInput) as ModelViewChange

const code = (view: UmlSpec, change: ModelViewChange, fit?: ModelViewFitTable) =>
  viewChangeProblem(view, change, MODEL, fit)?.code ?? null

describe('viewChangeProblem', () => {
  it('puts a component in a component view of its container (O1)', () => {
    expect(code(API_COMPONENTS, add('payments'))).toBeNull()
    expect(code(WEB_COMPONENTS, add('payments'))).toBe('view_parent')
    expect(code(CONTAINERS, add('payments'))).toBe('view_level')
    expect(viewChangeProblem(CONTAINERS, add('payments', 12), MODEL)?.message).toBe(
      'View 12 is a container view: a component belongs in a component view of its container. Add payments to a component view that draws api.',
    )
    expect(viewChangeProblem(WEB_COMPONENTS, add('payments', 12), MODEL)?.message).toBe(
      'View 12 does not draw api, the container of payments: add it to a component view of api.',
    )
  })

  it('puts a component without a container in any component view', () => {
    expect(code(WEB_COMPONENTS, add('loose'))).toBeNull()
  })

  it('puts a person or a system in a context view, a container in a container view', () => {
    expect(code(CONTEXT, add('customer'))).toBeNull()
    expect(code(CONTEXT, add('stripe'))).toBeNull()
    expect(code(CONTAINERS, add('stripe'))).toBe('view_level')
    expect(code(CONTAINERS, add('web'))).toBeNull()
    expect(code(CONTEXT, add('web'))).toBe('view_level')
    expect(code(API_COMPONENTS, add('web'))).toBe('view_level')
  })

  it('reads where each kind goes from one table, which a caller can replace', () => {
    expect(MODEL_VIEW_FIT.person.levels).toEqual(['context'])
    const wider: ModelViewFitTable = {
      ...MODEL_VIEW_FIT,
      person: { levels: ['context', 'container'], inParent: false },
    }
    expect(code(CONTAINERS, add('customer'))).toBe('view_level')
    expect(code(CONTAINERS, add('customer'), wider)).toBeNull()
  })

  it('adds to a C4 view only: a sequence participant is drawn by the owner', () => {
    expect(code(SEQUENCE, add('web'))).toBe('view_kind')
  })

  it('refuses a view that draws a box of that id as another kind', () => {
    const view = c4('component', {
      elements: [{ id: 'payments', kind: 'container', label: 'Payments' }],
      boundaries: [{ id: 'api', label: 'API', kind: 'container' }],
    })
    expect(code(view, add('payments'))).toBe('view_box_kind')
  })

  it('accepts adding an element the view already links (a no-op)', () => {
    expect(code(CONTAINERS, add('api'))).toBeNull()
  })

  it('names an element the model lacks', () => {
    expect(viewChangeProblem(CONTEXT, add('ghost'), MODEL)).toMatchObject({
      code: 'element_missing',
      message:
        'ghost does not exist in the model: create it in the batch or read it with get_model.',
    })
  })

  it('removes from a C4 view or a sequence, unless a step names the participant', () => {
    expect(code(CONTAINERS, remove('api'))).toBeNull()
    expect(code(SEQUENCE, remove('web'))).toBeNull()
    expect(code(SEQUENCE, remove('api'))).toBe('participant_in_use')
    const classes: UmlSpec = { kind: 'class', classes: [], relations: [] }
    expect(code(classes, remove('api'))).toBe('view_kind')
  })
})

describe('applyViewChange', () => {
  it('draws a new box with the model’s attributes, in its container’s boundary', () => {
    const view = applyViewChange(API_COMPONENTS, add('payments'), MODEL)
    expect(view).not.toBe(API_COMPONENTS)
    expect(view.kind === 'c4' && view.elements).toEqual([
      ...API_COMPONENTS.elements,
      {
        id: 'payments',
        kind: 'component',
        label: 'Payments',
        description: 'Takes payments.',
        technology: 'TypeScript',
        boundary: 'api',
      },
    ])
    expect(view.kind === 'c4' && view.layout).toEqual(API_COMPONENTS.layout)
  })

  it('draws a box outside any boundary when the view does not draw its parent', () => {
    const view = applyViewChange(CONTEXT, add('stripe'), MODEL)
    expect(view.kind === 'c4' && view.elements).toEqual([
      { id: 'stripe', kind: 'system', label: 'Stripe', external: true },
    ])
  })

  it('leaves the view as it is when it already links the element or it is unknown', () => {
    expect(applyViewChange(CONTAINERS, add('api'), MODEL)).toBe(CONTAINERS)
    expect(applyViewChange(CONTAINERS, add('ghost'), MODEL)).toBe(CONTAINERS)
  })

  it('removes a box as the model removes an element from a view', () => {
    const view = applyViewChange(CONTAINERS, remove('api'), MODEL)
    expect(view.kind === 'c4' && view.elements).toEqual([])
    expect(() => applyViewChange(SEQUENCE, remove('api'), MODEL)).toThrow(ModelRemoveError)
  })
})
