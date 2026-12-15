import { parseDiagramText } from '@coreloom-uml/uml'
import { describe, expect, it } from 'vitest'

import {
  numberedFrom,
  paletteElements,
  type PaletteSourceElement,
  reservedClashes,
  viewLinked,
} from '@/model/editor-model'

const element = (
  id: number,
  key: string,
  kind: PaletteSourceElement['kind'],
  extra: Partial<PaletteSourceElement> = {},
): PaletteSourceElement => ({
  id,
  key,
  kind,
  parentId: null,
  label: key.toUpperCase(),
  description: null,
  technology: null,
  external: false,
  shape: null,
  ...extra,
})

const VIEW = `C4Container
  title Shop
  Person(client, "Client")
  Container(api, "API", "Go")
  Container(api2, "API")
  Rel(client, api, "Uses")`

const c4 = (text: string) => {
  const diagram = parseDiagramText(text, 'mermaid').diagram
  if (!diagram) throw new Error('The test view does not read')
  return diagram
}

describe('paletteElements', () => {
  it('lists each element by key, with its parent and its outgoing relations by key', () => {
    const shop = element(1, 'shop', 'system')
    const api = element(2, 'api', 'container', {
      parentId: 1,
      technology: 'Go',
      description: 'Takes orders',
    })
    const db = element(3, 'db', 'container', { parentId: 1, shape: 'database', external: true })
    const palette = paletteElements({
      elements: [shop, api, db],
      relations: [
        { fromId: 2, toId: 3, label: 'Reads', technology: 'SQL' },
        { fromId: 3, toId: 2, label: '', technology: null },
      ],
    })
    expect(palette).toEqual([
      { id: 'shop', kind: 'system', label: 'SHOP' },
      {
        id: 'api',
        kind: 'container',
        label: 'API',
        description: 'Takes orders',
        technology: 'Go',
        parent: 'shop',
        relations: [{ to: 'db', label: 'Reads', technology: 'SQL' }],
      },
      {
        id: 'db',
        kind: 'container',
        label: 'DB',
        external: true,
        shape: 'database',
        parent: 'shop',
        relations: [{ to: 'api' }],
      },
    ])
  })

  it('drops a relation whose other end is not among the elements', () => {
    const palette = paletteElements({
      elements: [element(1, 'api', 'container')],
      relations: [{ fromId: 1, toId: 9, label: 'Calls', technology: null }],
    })
    expect(palette[0]?.relations).toBeUndefined()
  })
})

describe('viewLinked', () => {
  it('names the elements of the view that the model holds, as the same kind', () => {
    const model = [element(1, 'client', 'person'), element(2, 'api', 'system')]
    expect(viewLinked(VIEW, 'mermaid', model)).toEqual(['client'])
    expect(viewLinked(VIEW, 'mermaid', [...model, element(3, 'api', 'container')])).toEqual([
      'client',
    ])
    expect(viewLinked(VIEW, 'mermaid', [element(2, 'api', 'container')])).toEqual(['api'])
  })

  it('names nothing while the text does not read', () => {
    expect(
      viewLinked('C4Container\n  Container(api', 'mermaid', [element(1, 'api', 'container')]),
    ).toEqual([])
  })
})

describe('reservedClashes', () => {
  const before = c4(`C4Container
  Person(client, "Client")
  Container(api, "API", "Go")`)

  it('finds a new box whose id is a model key with a number after it', () => {
    expect(reservedClashes(before, c4(VIEW), ['client', 'api'])).toEqual([
      { id: 'api2', label: 'API', key: 'api' },
    ])
  })

  it('says nothing of a box the view had already, nor of one with a free id', () => {
    expect(reservedClashes(c4(VIEW), c4(VIEW), ['api'])).toEqual([])
    expect(reservedClashes(before, c4(VIEW), ['client'])).toEqual([])
  })

  it('says nothing when the numbered id is itself a key of the model', () => {
    expect(reservedClashes(before, c4(VIEW), ['api', 'api2'])).toEqual([])
  })

  it('reads only C4 views', () => {
    const sequence = c4('sequenceDiagram\n  participant api2\n')
    expect(reservedClashes(null, sequence, ['api'])).toEqual([])
  })

  it('finds a key that itself ends with a digit', () => {
    const after = c4(`C4Container\n  Container(db12, "Orders")`)
    expect(reservedClashes(null, after, ['db', 'db1'])).toEqual([
      { id: 'db12', label: 'Orders', key: 'db1' },
    ])
  })
})

describe('numberedFrom', () => {
  const keys = new Set(['db', 'db1', 'payments'])

  it('tries the prefixes left by removing the trailing digits one at a time, longest first', () => {
    expect(numberedFrom('db12', keys)).toBe('db1')
    expect(numberedFrom('db2', keys)).toBe('db')
    expect(numberedFrom('payments23', keys)).toBe('payments')
  })

  it('finds nothing for an id without trailing digits, nor for one no key starts', () => {
    expect(numberedFrom('payments', keys)).toBeUndefined()
    expect(numberedFrom('orders2', keys)).toBeUndefined()
    expect(numberedFrom('db1x2', keys)).toBeUndefined()
  })

  it('never strips an id down to nothing', () => {
    expect(numberedFrom('12', new Set(['', '1']))).toBe('1')
    expect(numberedFrom('1', new Set(['']))).toBeUndefined()
  })
})
