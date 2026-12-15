import { describe, expect, it } from 'vitest'
import {
  type ArchitectureModel,
  type C4Diagram,
  extractFromView,
  hydrateView,
  MODEL_LIMITS,
  type ModelElement,
  type ModelExtraction,
  type SequenceDiagram,
  type UmlSpec,
} from './index.ts'

const element = (
  key: string,
  kind: ModelElement['kind'],
  extra: Partial<ModelElement> = {},
): ModelElement => ({ key, kind, label: key, status: 'current', tags: [], links: [], ...extra })

const EMPTY: ArchitectureModel = { elements: [], relations: [] }

const CONTAINERS: C4Diagram = {
  kind: 'c4',
  level: 'container',
  elements: [
    { id: 'customer', kind: 'person', label: 'Customer' },
    { id: 'api', kind: 'container', label: 'API', technology: 'AdonisJS', boundary: 'shop' },
    { id: 'db', kind: 'container', label: 'Database', shape: 'database', boundary: 'shop' },
    { id: 'mailer', kind: 'system', label: 'Mailer', external: true },
  ],
  boundaries: [{ id: 'shop', label: 'Online shop', kind: 'system' }],
  relations: [
    { from: 'customer', to: 'api', label: 'Uses', technology: 'HTTPS' },
    { from: 'api', to: 'db', label: 'Reads', technology: 'SQL' },
    { from: 'api', to: 'mailer' },
  ],
}

/** The model once the view's first save is written. */
const MODEL: ArchitectureModel = {
  elements: [
    element('customer', 'person', { label: 'Customer' }),
    element('api', 'container', { parentKey: 'shop', label: 'API', technology: 'AdonisJS' }),
    element('db', 'container', { parentKey: 'shop', label: 'Database', shape: 'database' }),
    element('mailer', 'system', { label: 'Mailer', external: true }),
    element('shop', 'system', { label: 'Online shop' }),
  ],
  relations: [
    { fromKey: 'customer', toKey: 'api', label: 'Uses', technology: 'HTTPS' },
    { fromKey: 'api', toKey: 'db', label: 'Reads', technology: 'SQL' },
    { fromKey: 'api', toKey: 'mailer', label: '' },
  ],
}

const SEQUENCE: SequenceDiagram = {
  kind: 'sequence',
  participants: [
    { id: 'customer', kind: 'actor', label: 'Customer' },
    { id: 'api', label: 'API' },
    { id: 'Payment Gateway' },
  ],
  steps: [
    { type: 'message', from: 'customer', to: 'api', text: 'Checkout', arrow: 'sync' },
    { type: 'message', from: 'api', to: 'Payment Gateway', text: 'Charge', arrow: 'async' },
  ],
}

const writes = (x: ModelExtraction) => ({
  createElements: x.createElements,
  updateElements: x.updateElements,
  createRelations: x.createRelations,
  updateRelations: x.updateRelations,
})
const NOTHING = { createElements: [], updateElements: [], createRelations: [], updateRelations: [] }

const relabel = (view: C4Diagram, id: string, label: string): C4Diagram => ({
  ...view,
  elements: view.elements.map((e) => (e.id === id ? { ...e, label } : e)),
})

describe('extractFromView', () => {
  it('makes every box of a new C4 view join the model, with its parent from its boundary', () => {
    const x = extractFromView(CONTAINERS, null, EMPTY)
    expect(x.problems).toEqual([])
    expect(x.createElements).toEqual(MODEL.elements)
    expect(x.createRelations).toEqual(MODEL.relations)
    expect(x.updateElements).toEqual([])
    expect(x.updateRelations).toEqual([])
  })

  it('writes nothing for an unchanged C4 view once the model holds its elements', () => {
    const hydrated = hydrateView(CONTAINERS, MODEL)
    expect(writes(extractFromView(hydrated, hydrated, MODEL))).toEqual(NOTHING)
    expect(writes(extractFromView(hydrated, CONTAINERS, MODEL))).toEqual(NOTHING)
    expect(extractFromView(hydrated, CONTAINERS, MODEL).problems).toEqual([])
  })

  it('writes nothing for an unchanged sequence diagram once the model holds its participants', () => {
    const hydrated = hydrateView(SEQUENCE, MODEL)
    expect(extractFromView(hydrated, hydrated, MODEL)).toEqual({ ...NOTHING, problems: [] })
    expect(extractFromView(hydrated, SEQUENCE, MODEL)).toEqual({ ...NOTHING, problems: [] })
    // Another view renamed the API since this one was stored: reading it shows the new name.
    const renamed = {
      ...MODEL,
      elements: MODEL.elements.map((e) => (e.key === 'api' ? { ...e, label: 'Gateway' } : e)),
    }
    const reread = hydrateView(SEQUENCE, renamed)
    expect(extractFromView(reread, SEQUENCE, renamed)).toEqual({ ...NOTHING, problems: [] })
  })

  it('links a sequence participant only when its id is a key, and never creates one', () => {
    const x = extractFromView(SEQUENCE, null, EMPTY)
    expect(x).toEqual({ ...NOTHING, problems: [] })
    const linked = extractFromView(
      { ...SEQUENCE, participants: [{ id: 'api', label: 'Backend' }] },
      null,
      MODEL,
    )
    expect(linked.problems).toMatchObject([{ code: 'differs_from_model', key: 'api' }])
    expect(writes(linked)).toEqual(NOTHING)
  })

  it('writes a sequence participant label changed in this view', () => {
    const edited = {
      ...SEQUENCE,
      participants: SEQUENCE.participants.map((p) =>
        p.id === 'api' ? { ...p, label: 'Backend' } : p,
      ),
    }
    expect(writes(extractFromView(edited, SEQUENCE, MODEL))).toEqual({
      ...NOTHING,
      updateElements: [{ key: 'api', changes: { label: 'Backend' } }],
    })
  })

  it('writes the shared attributes and the parent changed in this view', () => {
    const edited: C4Diagram = {
      ...CONTAINERS,
      elements: CONTAINERS.elements.map((e) => {
        if (e.id === 'api') {
          const { technology, boundary, ...rest } = e
          return { ...rest, label: 'Gateway', description: 'Front door' }
        }
        if (e.id === 'db') return { ...e, shape: 'box' as const }
        return e
      }),
      boundaries: [{ id: 'shop', label: 'Shop', kind: 'system' }],
      relations: CONTAINERS.relations.map((r) =>
        r.to === 'db' ? { ...r, technology: 'Prisma' } : r,
      ),
    }
    const x = extractFromView(edited, CONTAINERS, MODEL)
    expect(x.problems).toEqual([])
    expect(x.updateElements).toEqual([
      {
        key: 'api',
        changes: { label: 'Gateway', description: 'Front door', technology: null, parentKey: null },
      },
      { key: 'db', changes: { shape: 'box' } },
      { key: 'shop', changes: { label: 'Shop' } },
    ])
    expect(x.updateRelations).toEqual([
      { fromKey: 'api', toKey: 'db', label: 'Reads', changes: { technology: 'Prisma' } },
    ])
    expect(x.createElements).toEqual([])
    expect(x.createRelations).toEqual([])
  })

  it('does not revert a newer label from the model in a stale tab', () => {
    const renamed = {
      ...MODEL,
      elements: MODEL.elements.map((e) => (e.key === 'api' ? { ...e, label: 'Gateway' } : e)),
    }
    // The tab still shows "API", as stored before; the user moved nothing but saved.
    expect(writes(extractFromView(CONTAINERS, CONTAINERS, renamed))).toEqual(NOTHING)
    // The user renamed another box in the same stale tab: only that one is written.
    const edited = relabel(CONTAINERS, 'db', 'Orders DB')
    expect(writes(extractFromView(edited, CONTAINERS, renamed))).toEqual({
      ...NOTHING,
      updateElements: [{ key: 'db', changes: { label: 'Orders DB' } }],
    })
  })

  it('does not revert a model change made after the editor loaded the view (staleKeys)', () => {
    const withLabel = (model: ArchitectureModel, label: string): ArchitectureModel => ({
      ...model,
      elements: model.elements.map((e) => (e.key === 'api' ? { ...e, label } : e)),
    })
    // 1. The view is stored with L0.
    const stored = relabel(CONTAINERS, 'api', 'L0')
    // 2. The tab opens while the model says L1: it shows L1 (its base).
    const base = hydrateView(stored, withLabel(MODEL, 'L1'))
    // 3. Another view renames the element to L2; the tab saves L1 untouched.
    const model = withLabel(MODEL, 'L2')
    const saved = base
    // With the editor's base, nothing changed in this view.
    expect(writes(extractFromView(saved, base, model))).toEqual(NOTHING)
    // With the stored content as base, the known one-step limit would write L1 back...
    expect(writes(extractFromView(saved, stored, model)).updateElements).toEqual([
      { key: 'api', changes: { label: 'L1' } },
    ])
    // ...which `staleKeys` closes, with a warning.
    const x = extractFromView(saved, stored, model, { staleKeys: new Set(['api']) })
    expect(writes(x)).toEqual(NOTHING)
    expect(x.problems).toMatchObject([{ code: 'stale_element', severity: 'warning', key: 'api' }])
    // A stale element's parent is not written either; other elements still are.
    const moved: C4Diagram = {
      ...(saved as C4Diagram),
      elements: (saved as C4Diagram).elements.map((e) => {
        if (e.id === 'api') {
          const { boundary, ...rest } = e
          return rest
        }
        return e.id === 'db' ? { ...e, label: 'Orders DB' } : e
      }),
    }
    const y = extractFromView(moved, base, model, { staleKeys: new Set(['api']) })
    expect(writes(y)).toEqual({
      ...NOTHING,
      updateElements: [{ key: 'db', changes: { label: 'Orders DB' } }],
    })
    expect(y.problems.map((p) => [p.code, p.key])).toEqual([['stale_element', 'api']])
  })

  it('drops a stale sequence participant label', () => {
    const edited = {
      ...SEQUENCE,
      participants: SEQUENCE.participants.map((p) =>
        p.id === 'api' ? { ...p, label: 'Backend' } : p,
      ),
    }
    const x = extractFromView(edited, SEQUENCE, MODEL, { staleKeys: new Set(['api']) })
    expect(writes(x)).toEqual(NOTHING)
    expect(x.problems).toMatchObject([{ code: 'stale_element', key: 'api' }])
  })

  it('keeps the parent of a box moved into a plain sub-boundary of its parent', () => {
    const inBackend: C4Diagram = {
      ...CONTAINERS,
      elements: CONTAINERS.elements.map((e) =>
        e.id === 'api' ? { ...e, boundary: 'backend' } : e,
      ),
      boundaries: [
        { id: 'shop', label: 'Online shop', kind: 'system' },
        { id: 'backend', label: 'Backend', kind: 'boundary', parent: 'shop' },
      ],
    }
    expect(extractFromView(inBackend, CONTAINERS, MODEL)).toEqual({ ...NOTHING, problems: [] })
    // A new box drawn there gets the system as parent.
    const added: C4Diagram = {
      ...inBackend,
      elements: [
        ...inBackend.elements,
        { id: 'worker', kind: 'container', label: 'Worker', boundary: 'backend' },
      ],
    }
    expect(extractFromView(added, inBackend, MODEL).createElements).toMatchObject([
      { key: 'worker', parentKey: 'shop' },
    ])
  })

  it('lets the model win for an existing element new to this view, with a warning', () => {
    const view: C4Diagram = {
      kind: 'c4',
      level: 'context',
      elements: [
        { id: 'api', kind: 'container', label: 'Backend' },
        { id: 'customer', kind: 'person', label: 'Customer' },
      ],
      relations: [{ from: 'customer', to: 'api', label: 'Uses', technology: 'gRPC' }],
    }
    const x = extractFromView(view, null, MODEL)
    expect(writes(x)).toEqual(NOTHING)
    expect(x.problems).toMatchObject([
      { code: 'differs_from_model', severity: 'warning', key: 'api' },
      {
        code: 'differs_from_model',
        severity: 'warning',
        relation: { fromKey: 'customer', toKey: 'api', label: 'Uses' },
      },
    ])
  })

  it('reports a box drawn as another kind than the model and leaves it out', () => {
    const view = {
      ...CONTAINERS,
      elements: [{ id: 'mailer', kind: 'container' as const, label: 'Mailer' }],
      relations: [],
    }
    const x = extractFromView(view, CONTAINERS, MODEL)
    expect(writes(x)).toEqual(NOTHING)
    expect(x.problems).toEqual([
      {
        code: 'kind_mismatch',
        severity: 'warning',
        message:
          'mailer is a system in the model but the view draws it as a container: it stays out of the model.',
        key: 'mailer',
      },
    ])
  })

  it('leaves out an id that cannot be a key, with a warning, and its relations', () => {
    const view: C4Diagram = {
      kind: 'c4',
      level: 'context',
      elements: [
        { id: 'web-app', kind: 'system', label: 'Web app' },
        { id: 'title', kind: 'system', label: 'Title' },
        { id: 'customer', kind: 'person', label: 'Customer' },
      ],
      relations: [{ from: 'customer', to: 'web-app', label: 'Uses' }],
    }
    const x = extractFromView(view, null, EMPTY)
    expect(x.createElements.map((e) => e.key)).toEqual(['customer'])
    expect(x.createRelations).toEqual([])
    expect(x.problems).toMatchObject([
      { code: 'invalid_key', severity: 'warning', key: 'web-app' },
      { code: 'invalid_key', severity: 'warning', key: 'title' },
    ])
  })

  it('deletes nothing when a box is removed from the view', () => {
    const view = {
      ...CONTAINERS,
      elements: CONTAINERS.elements.filter((e) => e.id !== 'db'),
      relations: [],
    }
    expect(extractFromView(view, CONTAINERS, MODEL)).toEqual({ ...NOTHING, problems: [] })
  })

  it('takes a parent only from a boundary of an allowed kind', () => {
    const view: C4Diagram = {
      kind: 'c4',
      level: 'component',
      elements: [
        { id: 'orders', kind: 'component', label: 'Orders', boundary: 'api' },
        { id: 'billing', kind: 'component', label: 'Billing', boundary: 'shop' },
      ],
      boundaries: [
        { id: 'shop', label: 'Online shop', kind: 'system' },
        { id: 'api', label: 'API', kind: 'container', parent: 'shop' },
      ],
      relations: [],
    }
    const x = extractFromView(view, null, MODEL)
    expect(x.createElements.map((e) => [e.key, e.parentKey])).toEqual([
      ['orders', 'api'],
      ['billing', undefined],
    ])
    expect(x.problems).toEqual([])
  })

  it('adds the coherence problems of the model after the save, about what it touches', () => {
    const long = 'x'.repeat(MODEL_LIMITS.labelLength + 1)
    // The model already holds an unrelated problem: it does not block this save.
    const broken = {
      ...MODEL,
      elements: [...MODEL.elements, element('ghost', 'container', { parentKey: 'nowhere' })],
    }
    const x = extractFromView(relabel(CONTAINERS, 'db', long), CONTAINERS, broken)
    expect(x.updateElements).toEqual([{ key: 'db', changes: { label: long } }])
    expect(x.problems).toMatchObject([{ code: 'invalid_value', severity: 'error', key: 'db' }])
  })

  it('blocks a new box whose label is over the bound', () => {
    const long = 'x'.repeat(MODEL_LIMITS.labelLength + 1)
    const view = relabel(CONTAINERS, 'db', long)
    expect(extractFromView(view, null, EMPTY).problems).toMatchObject([
      { code: 'invalid_value', severity: 'error', key: 'db' },
    ])
  })

  it('reports a problem about the whole model only when the save creates something', () => {
    const crowded: ArchitectureModel = {
      elements: [
        ...MODEL.elements,
        ...Array.from({ length: MODEL_LIMITS.elements }, (_, i) =>
          element(`filler_${i}`, 'person'),
        ),
      ],
      relations: MODEL.relations,
    }
    const hydrated = hydrateView(SEQUENCE, crowded)
    expect(extractFromView(hydrated, hydrated, crowded).problems).toEqual([])
    const edited = relabel(CONTAINERS, 'db', 'Orders DB')
    expect(extractFromView(edited, CONTAINERS, crowded).problems).toEqual([])
    const added: C4Diagram = {
      ...CONTAINERS,
      elements: [...CONTAINERS.elements, { id: 'worker', kind: 'container', label: 'Worker' }],
    }
    expect(extractFromView(added, CONTAINERS, crowded).problems).toEqual([
      {
        code: 'invalid_value',
        severity: 'error',
        message: `The model holds more than ${MODEL_LIMITS.elements} elements.`,
      },
    ])
  })

  it('writes nothing for views that are not C4 or sequence', () => {
    const view: UmlSpec = { kind: 'class', classes: [{ id: 'api' }], relations: [] }
    expect(extractFromView(view, null, EMPTY)).toEqual({ ...NOTHING, problems: [] })
  })
})
