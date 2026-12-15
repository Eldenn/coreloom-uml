import { parseDiagramText } from '@coreloom-uml/uml'
import { describe, expect, it } from 'vitest'

import {
  type AppearanceRead,
  type Crumb,
  crumbsOf,
  drillDown,
  generatedOf,
  generatedTitle,
  type ProjectModelRead,
  savedViewSource,
  toArchitectureModel,
  TRAIL_LIMIT,
  trailAfter,
} from '@/model/generated-views'

type Element = ProjectModelRead['elements'][number]

const element = (
  id: number,
  key: string,
  kind: Element['kind'],
  extra: Partial<Element> = {},
): Element => ({
  id,
  key,
  kind,
  parentId: null,
  label: key.toUpperCase(),
  description: null,
  technology: null,
  external: false,
  shape: null,
  status: 'current',
  owner: null,
  tags: [],
  links: [],
  ...extra,
})

const MODEL: ProjectModelRead = {
  elements: [
    element(1, 'customer', 'person'),
    element(2, 'shop', 'system'),
    element(3, 'api', 'container', { parentId: 2, technology: 'Go' }),
    element(4, 'bank', 'system', { external: true }),
  ],
  relations: [
    { fromId: 1, toId: 3, label: 'Uses', technology: null, interaction: null },
    { fromId: 3, toId: 4, label: 'Charges', technology: 'HTTPS', interaction: 'sync' },
  ],
}

describe('toArchitectureModel', () => {
  it('names parents and relation ends by key, and leaves out empty attributes', () => {
    const model = toArchitectureModel(MODEL)
    expect(model.elements[2]).toEqual({
      key: 'api',
      kind: 'container',
      label: 'API',
      status: 'current',
      tags: [],
      links: [],
      parentKey: 'shop',
      technology: 'Go',
    })
    expect(model.relations).toEqual([
      { fromKey: 'customer', toKey: 'api', label: 'Uses' },
      { fromKey: 'api', toKey: 'bank', label: 'Charges', technology: 'HTTPS', interaction: 'sync' },
    ])
  })
})

describe('generatedOf', () => {
  it('generates a system’s context and containers, and nothing for another kind', () => {
    const context = generatedOf(MODEL, 'context', 'shop')
    expect(context.system).toEqual({ key: 'shop', label: 'SHOP' })
    expect(context.diagram?.level).toBe('context')
    expect(context.diagram?.elements.map((e) => e.id)).toContain('shop')
    const containers = generatedOf(MODEL, 'container', 'shop')
    expect(containers.diagram?.level).toBe('container')
    expect(containers.diagram?.elements.map((e) => e.id)).toContain('api')
    expect(generatedOf(MODEL, 'context', 'api').diagram).toBeNull()
  })
})

describe('savedViewSource', () => {
  it('writes the generated view as Mermaid under the title typed, read back unchanged', () => {
    const generated = generatedOf(MODEL, 'container', 'shop').diagram
    if (!generated) throw new Error('expected a generated view')
    const saved = savedViewSource(generated, 'Shop, inside')
    expect(saved.format).toBe('mermaid')
    expect(saved.source.startsWith('C4Container')).toBe(true)
    const read = parseDiagramText(saved.source, 'mermaid')
    expect(read.problems).toEqual([])
    // Mermaid writes the elements outside any boundary first: only their order may change.
    const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)
    const back = read.diagram?.kind === 'c4' ? read.diagram : null
    expect(back && { ...back, elements: back.elements.toSorted(byId) }).toEqual({
      ...generated,
      title: 'Shop, inside',
      elements: generated.elements.toSorted(byId),
    })
  })
})

const view = (
  architectureId: number,
  diagramId: number,
  level: AppearanceRead['level'],
  extra: Partial<AppearanceRead> = {},
): AppearanceRead => ({
  architectureId,
  architectureTitle: `Arch ${String(architectureId)}`,
  diagramId,
  title: `View ${String(diagramId)}`,
  kind: 'c4',
  level,
  asBoundary: true,
  ...extra,
})

const at = (architectureId: number, diagramId = 999) => ({ architectureId, diagramId })

describe('drillDown', () => {
  const shop = { key: 'shop', kind: 'system' as const }
  const api = { key: 'api', kind: 'container' as const }
  const pay = { key: 'pay', kind: 'system' as const }

  it('opens the view of the level below, preferring the architecture open', () => {
    const appearances = [view(1, 10, 'context'), view(2, 20, 'container'), view(3, 30, 'container')]
    expect(drillDown(shop, appearances, at(3))).toEqual({ to: 'view', view: appearances[2] })
    expect(drillDown(shop, appearances, at(1))).toEqual({ to: 'view', view: appearances[1] })
  })

  it('never opens a view drawing the element as an outside box, nor the view open', () => {
    // "Containers of Shop" (20) draws Pay as an external system: not Pay's inside.
    const outside = view(1, 20, 'container', { asBoundary: false })
    expect(drillDown(pay, [view(1, 10, 'context'), outside], at(1, 20))).toEqual({
      to: 'generated',
      kind: 'container',
      systemKey: 'pay',
    })
    // Pay's own containers view, open already: not opened again.
    const inside = view(1, 21, 'container')
    expect(drillDown(pay, [inside], at(1, 21))).toEqual({
      to: 'generated',
      kind: 'container',
      systemKey: 'pay',
    })
    expect(drillDown(pay, [outside, inside], at(1, 20))).toEqual({ to: 'view', view: inside })
  })

  it('falls back to the generated containers of a system, and to nothing for a container', () => {
    const appearances = [view(1, 10, 'context'), view(1, 11, null, { kind: 'sequence' })]
    expect(drillDown(shop, appearances, at(1))).toEqual({
      to: 'generated',
      kind: 'container',
      systemKey: 'shop',
    })
    expect(drillDown(api, [view(1, 12, 'container')], at(1))).toEqual({ to: 'nothing' })
    expect(drillDown(api, [view(1, 13, 'component')], at(1))).toEqual({
      to: 'view',
      view: view(1, 13, 'component'),
    })
  })

  it('has nothing below a person or a component', () => {
    expect(drillDown({ key: 'customer', kind: 'person' }, [], at(1))).toEqual({ to: 'nothing' })
    expect(drillDown({ key: 'orders', kind: 'component' }, [], at(1))).toEqual({ to: 'nothing' })
  })
})

const crumb = (diagramId: number): Crumb => ({
  architectureId: 1,
  diagramId,
  title: `V${String(diagramId)}`,
})

describe('trailAfter and crumbsOf', () => {
  it('adds the view left, and cuts the trail when going into a view already on it', () => {
    const trail = trailAfter([crumb(1)], crumb(2), { diagramId: 3 })
    expect(trail.map((c) => c.diagramId)).toEqual([1, 2])
    expect(trailAfter(trail, crumb(3), { diagramId: 1 })).toEqual([])
    expect(trailAfter(trail, crumb(3), { diagramId: 2 }).map((c) => c.diagramId)).toEqual([1])
  })

  it('keeps the last steps only', () => {
    const long = Array.from({ length: TRAIL_LIMIT }, (_, index) => crumb(index + 1))
    const trail = trailAfter(long, crumb(100), { diagramId: 200 })
    expect(trail).toHaveLength(TRAIL_LIMIT)
    expect(trail.at(-1)?.diagramId).toBe(100)
    expect(trail[0]?.diagramId).toBe(2)
  })

  it('gives each step the trail that leads to it', () => {
    expect(
      crumbsOf([crumb(1), crumb(2)]).map((step) => step.trail.map((c) => c.diagramId)),
    ).toEqual([[], [1]])
  })
})

describe('generatedTitle', () => {
  it('names the view after its kind and its system', () => {
    const t = {
      context: (s: string) => `Context of ${s}`,
      containers: (s: string) => `Containers of ${s}`,
    }
    const system = { key: 'shop', label: 'Shop' }
    expect(generatedTitle({ kind: 'context', system }, t)).toBe('Context of Shop')
    expect(generatedTitle({ kind: 'container', system }, t)).toBe('Containers of Shop')
  })
})
