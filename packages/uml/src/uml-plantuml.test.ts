import { describe, expect, it } from 'vitest'
import { parsePlantUml, type SequenceDiagram } from './index.ts'

describe('parsePlantUml', () => {
  it('keeps an id that starts with a skipped keyword, and still skips the keyword lines', () => {
    const text = [
      '@startuml',
      'hide footbox',
      'skinparam monochrome true',
      'legend',
      'endlegend',
      'header_api -> showroom : y',
      'showroom -> header_api : z',
      '@enduml',
    ].join('\n')
    const result = parsePlantUml(text)
    const diagram = result.diagram as SequenceDiagram
    expect(diagram.kind).toBe('sequence')
    expect(diagram.participants.map((p) => p.id)).toEqual(['header_api', 'showroom'])
    expect(diagram.steps).toMatchObject([
      { type: 'message', from: 'header_api', to: 'showroom', text: 'y' },
      { type: 'message', from: 'showroom', to: 'header_api', text: 'z' },
    ])
    expect(result.problems.map((p) => p.line)).toEqual([2, 3, 4, 5])
  })
})
