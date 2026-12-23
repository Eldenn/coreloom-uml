import { linkedKeys, parseDiagramText } from '@coreloom-uml/uml'
import { describe, expect, it } from 'vitest'

import { newDiagramTemplates, startingText } from '@/lib/diagram-start'

const TEMPLATES = [
  { kind: 'c4' as const, text: 'C4Context\n  Person(user, "User")' },
  { kind: 'sequence' as const, text: 'sequenceDiagram\n  actor User' },
  { kind: 'class' as const, text: 'classDiagram\n  class Order' },
  { kind: 'deployment' as const, text: '@startuml\nnode "Web" as web\n@enduml' },
]

describe('startingText', () => {
  it("opens a view outside the model with its kind's template, in that template's format", () => {
    expect(startingText('c4', false, TEMPLATES)).toEqual({
      value: 'C4Context\n  Person(user, "User")',
      format: 'mermaid',
    })
    expect(startingText('deployment', false, TEMPLATES).format).toBe('plantuml')
  })

  it('opens a C4 or sequence view of a linked architecture empty, so nothing reads as the model', () => {
    const model = { elements: [{ key: 'user', kind: 'person' as const }] }
    for (const kind of ['c4', 'sequence'] as const) {
      const start = startingText(kind, true, TEMPLATES)
      const result = parseDiagramText(start.value, start.format)
      expect(result.problems.filter((p) => p.severity === 'error')).toEqual([])
      expect(result.diagram?.kind).toBe(kind)
      if (!result.diagram) throw new Error('The empty view does not read')
      expect([...linkedKeys(result.diagram, model)]).toEqual([])
    }
  })

  it('keeps the template of a kind the model does not read, even in a linked architecture', () => {
    expect(startingText('class', true, TEMPLATES).value).toBe('classDiagram\n  class Order')
  })

  it('opens empty when no template exists for the kind', () => {
    expect(startingText('er', false, TEMPLATES)).toEqual({ value: '', format: 'mermaid' })
  })
})

describe('newDiagramTemplates', () => {
  it('empties the C4 and sequence templates of a linked architecture, and only those', () => {
    expect(newDiagramTemplates(true, TEMPLATES)).toEqual([
      { kind: 'c4', text: 'C4Context' },
      { kind: 'sequence', text: 'sequenceDiagram' },
      TEMPLATES[2],
      TEMPLATES[3],
    ])
  })

  it('keeps every template of an architecture outside the model', () => {
    expect(newDiagramTemplates(false, TEMPLATES)).toEqual(TEMPLATES)
  })
})
