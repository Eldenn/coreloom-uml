import { describe, expect, it } from 'vitest'
import {
  type C4Diagram,
  isModelKey,
  MODEL_KEY_PATTERN,
  MODEL_RESERVED_KEYS,
  modelElementSchema,
  parseMermaid,
  parsePlantUml,
  type SequenceDiagram,
  toMermaid,
  toPlantUml,
  type UmlParseResult,
  type UmlSpec,
} from './index.ts'

const c4View = (key: string): C4Diagram => ({
  kind: 'c4',
  level: 'component',
  elements: [
    { id: key, kind: 'container', label: 'The box', boundary: 'shop' },
    { id: 'other', kind: 'component', label: 'Other', boundary: 'inner' },
  ],
  boundaries: [
    { id: 'shop', label: 'Shop', kind: 'system' },
    { id: 'inner', label: 'Inner', kind: 'container', parent: 'shop' },
  ],
  relations: [
    { from: key, to: 'other', label: 'Calls' },
    { from: 'other', to: key, label: 'Answers' },
  ],
})

const boundaryView = (key: string): C4Diagram => ({
  kind: 'c4',
  level: 'container',
  elements: [{ id: 'other', kind: 'container', label: 'Other', boundary: key }],
  boundaries: [{ id: key, label: 'The system', kind: 'system' }],
  relations: [],
})

const sequenceView = (key: string): SequenceDiagram => ({
  kind: 'sequence',
  participants: [{ id: key, label: 'The box' }, { id: 'other' }],
  steps: [
    { type: 'message', from: key, to: 'other', text: 'ping', arrow: 'sync' },
    { type: 'message', from: 'other', to: key, text: 'pong', arrow: 'reply' },
    { type: 'activation', participant: key, active: true },
    { type: 'note', position: 'over', participants: [key, 'other'], text: 'Both' },
    { type: 'activation', participant: key, active: false },
  ],
})

/** JSON with object keys sorted, so two equal values give the same text. */
const canonical = (value: unknown) =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  )

/** Whether the view reads back the same, ids and every reference, from each text format. */
function roundTrips(view: UmlSpec): boolean {
  const same = (r: UmlParseResult) => {
    if (r.problems.length || !r.diagram) return false
    const { title, ...read } = r.diagram as UmlSpec & { title?: string }
    return canonical(read) === canonical(view)
  }
  return same(parseMermaid(toMermaid(view))) && same(parsePlantUml(toPlantUml(view)))
}

const views = (key: string) => [c4View(key), boundaryView(key), sequenceView(key)]

describe('model keys', () => {
  it('keeps every valid key, and every reference to it, through Mermaid and PlantUML', () => {
    const keys = ['api', 'web_app', '_internal', 'Api2', 'A', 'order_service_v2']
    // Ids that start with a word PlantUML reserves, and Mermaid and C4 keywords.
    const nearReserved = ['header_service', 'showroom', 'scaler', 'legendary', 'title_x', 'Hide_x']
    const keywords = ['end', 'loop', 'alt', 'note', 'participant', 'actor', 'box', 'Rel', 'System']
    for (const key of [...keys, ...nearReserved, ...keywords]) {
      expect(isModelKey(key), key).toBe(true)
      for (const view of views(key)) expect(roundTrips(view), `${key} in ${view.kind}`).toBe(true)
    }
  })

  it('reserves exactly the words a PlantUML sequence diagram loses, whatever their case', () => {
    for (const word of MODEL_RESERVED_KEYS)
      for (const key of [word, word.toUpperCase(), word[0]?.toUpperCase() + word.slice(1)]) {
        expect(MODEL_KEY_PATTERN.test(key)).toBe(true)
        expect(isModelKey(key), key).toBe(false)
        expect(roundTrips(sequenceView(key)), key).toBe(false)
      }
  })

  it('refuses a reserved word in the schema', () => {
    const element = {
      key: 'Title',
      kind: 'system',
      label: 'T',
      status: 'current',
      tags: [],
      links: [],
    }
    expect(modelElementSchema.safeParse(element).success).toBe(false)
    expect(modelElementSchema.safeParse({ ...element, key: 'titles' }).success).toBe(true)
  })
})
