import { describe, expect, it } from 'vitest'
import {
  type ArchitectureModel,
  generatedView,
  lowerLevelOf,
  type ModelElement,
  validateDiagram,
} from './index.ts'

const element = (
  key: string,
  kind: ModelElement['kind'],
  extra: Partial<ModelElement> = {},
): ModelElement => ({ key, kind, label: key, status: 'current', tags: [], links: [], ...extra })

const MODEL: ArchitectureModel = {
  elements: [
    element('customer', 'person', { label: 'Customer', description: 'Buys things' }),
    element('admin', 'person'),
    element('shop', 'system', { label: 'Online shop' }),
    element('web', 'container', { parentKey: 'shop', label: 'Web', technology: 'React' }),
    element('api', 'container', { parentKey: 'shop', label: 'API', technology: 'Go' }),
    element('db', 'container', { parentKey: 'shop', label: 'DB', shape: 'database' }),
    element('orders', 'component', { parentKey: 'api' }),
    element('payments', 'system', { label: 'Payments', external: true }),
    element('gateway', 'container', { parentKey: 'payments' }),
    element('mailer', 'system', { label: 'Mailer', external: true }),
    element('analytics', 'system'),
    element('legacy', 'container', { label: 'Legacy' }),
  ],
  relations: [
    { fromKey: 'customer', toKey: 'web', label: 'Uses' },
    { fromKey: 'web', toKey: 'api', label: 'Calls', technology: 'JSON' },
    { fromKey: 'api', toKey: 'db', label: 'Reads', technology: 'SQL' },
    { fromKey: 'api', toKey: 'gateway', label: 'Charges', technology: 'HTTPS' },
    { fromKey: 'orders', toKey: 'gateway', label: 'Pays' },
    { fromKey: 'api', toKey: 'mailer', label: 'Sends', technology: 'SMTP' },
    { fromKey: 'api', toKey: 'legacy', label: 'Syncs' },
    { fromKey: 'payments', toKey: 'analytics', label: 'Reports' },
    { fromKey: 'admin', toKey: 'analytics', label: 'Reads' },
    { fromKey: 'mailer', toKey: 'shop', label: 'Bounces', technology: 'Webhook' },
  ],
}

describe('generatedView', () => {
  it('draws a system among the people and systems it talks to, implied relations included', () => {
    const view = generatedView(MODEL, { kind: 'context', system: 'shop' })
    expect(view).toEqual({
      kind: 'c4',
      level: 'context',
      title: 'System context: Online shop',
      elements: [
        { id: 'customer', kind: 'person', label: 'Customer', description: 'Buys things' },
        { id: 'mailer', kind: 'system', label: 'Mailer', external: true },
        { id: 'payments', kind: 'system', label: 'Payments', external: true },
        { id: 'shop', kind: 'system', label: 'Online shop' },
      ],
      relations: [
        { from: 'customer', to: 'shop', label: 'Uses' },
        { from: 'mailer', to: 'shop', label: 'Bounces', technology: 'Webhook' },
        { from: 'shop', to: 'mailer', label: 'Sends' },
        { from: 'shop', to: 'payments', label: 'Charges' },
        { from: 'shop', to: 'payments', label: 'Pays' },
      ],
    })
    expect(validateDiagram(view)).toEqual({ diagram: view, problems: [] })
  })

  it('leaves out what does not talk to the system and every inner box', () => {
    const view = generatedView(MODEL, { kind: 'context', system: 'shop' })
    const ids = view?.elements.map((e) => e.id) ?? []
    for (const unrelated of ['admin', 'analytics', 'legacy', 'api', 'gateway', 'orders'])
      expect(ids).not.toContain(unrelated)
    expect(generatedView(MODEL, { kind: 'context', system: 'analytics' })?.elements).toEqual([
      { id: 'admin', kind: 'person', label: 'admin' },
      { id: 'analytics', kind: 'system', label: 'analytics' },
      { id: 'payments', kind: 'system', label: 'Payments', external: true },
    ])
  })

  it('draws a system boundary with its containers and what they talk to, lifted to its system', () => {
    const view = generatedView(MODEL, { kind: 'container', system: 'shop' })
    expect(view).toEqual({
      kind: 'c4',
      level: 'container',
      title: 'Containers: Online shop',
      elements: [
        { id: 'api', kind: 'container', label: 'API', technology: 'Go', boundary: 'shop' },
        { id: 'customer', kind: 'person', label: 'Customer', description: 'Buys things' },
        { id: 'db', kind: 'container', label: 'DB', shape: 'database', boundary: 'shop' },
        { id: 'legacy', kind: 'container', label: 'Legacy' },
        { id: 'mailer', kind: 'system', label: 'Mailer', external: true },
        { id: 'payments', kind: 'system', label: 'Payments', external: true },
        { id: 'web', kind: 'container', label: 'Web', technology: 'React', boundary: 'shop' },
      ],
      boundaries: [{ id: 'shop', label: 'Online shop', kind: 'system' }],
      relations: [
        { from: 'api', to: 'db', label: 'Reads', technology: 'SQL' },
        { from: 'api', to: 'legacy', label: 'Syncs' },
        { from: 'api', to: 'mailer', label: 'Sends', technology: 'SMTP' },
        { from: 'api', to: 'payments', label: 'Charges' },
        { from: 'api', to: 'payments', label: 'Pays' },
        { from: 'customer', to: 'web', label: 'Uses' },
        { from: 'web', to: 'api', label: 'Calls', technology: 'JSON' },
      ],
    })
    expect(validateDiagram(view)).toEqual({ diagram: view, problems: [] })
  })

  it('keeps the technology of a stored relation a lifted one would duplicate', () => {
    const model: ArchitectureModel = {
      elements: MODEL.elements,
      relations: [
        { fromKey: 'orders', toKey: 'db', label: 'Reads' },
        { fromKey: 'api', toKey: 'db', label: 'Reads', technology: 'SQL' },
      ],
    }
    expect(generatedView(model, { kind: 'container', system: 'shop' })?.relations).toEqual([
      { from: 'api', to: 'db', label: 'Reads', technology: 'SQL' },
    ])
  })

  it('answers null for a key that is not a system', () => {
    expect(generatedView(MODEL, { kind: 'context', system: 'api' })).toBeNull()
    expect(generatedView(MODEL, { kind: 'container', system: 'nowhere' })).toBeNull()
  })

  it('gives the same view whatever the order of the rows', () => {
    const reversed = {
      elements: [...MODEL.elements].reverse(),
      relations: [...MODEL.relations].reverse(),
    }
    for (const kind of ['context', 'container'] as const)
      expect(generatedView(reversed, { kind, system: 'shop' })).toEqual(
        generatedView(MODEL, { kind, system: 'shop' }),
      )
  })
})

describe('lowerLevelOf', () => {
  it('names the level that draws inside a system or a container, none below', () => {
    expect(lowerLevelOf({ kind: 'system' })).toBe('container')
    expect(lowerLevelOf({ kind: 'container' })).toBe('component')
    expect(lowerLevelOf({ kind: 'component' })).toBeNull()
    expect(lowerLevelOf({ kind: 'person' })).toBeNull()
  })
})
