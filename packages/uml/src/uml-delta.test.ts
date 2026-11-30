import { describe, expect, it } from 'vitest'
import { type UmlSpec, umlDelta } from './index.ts'

const base: UmlSpec = {
  kind: 'class',
  classes: [
    { id: 'Order', attributes: [{ text: 'id: string' }] },
    { id: 'Payment' },
    { id: 'Invoice' },
  ],
  relations: [
    { from: 'Order', to: 'Payment', kind: 'association', label: 'pays' },
    { from: 'Order', to: 'Invoice', kind: 'dependency' },
  ],
  layout: { Order: { x: 0, y: 0 }, Payment: { x: 200, y: 0 } },
}

describe('umlDelta', () => {
  it('finds nothing between a diagram and itself', () => {
    expect(umlDelta(base, structuredClone(base))).toEqual([])
  })

  it('lists elements added, removed, changed, renamed and moved', () => {
    const after: UmlSpec = {
      kind: 'class',
      classes: [
        { id: 'Order', attributes: [{ text: 'id: uuid' }] },
        { id: 'Payment', label: 'Charge' },
        { id: 'Refund' },
      ],
      relations: [],
      layout: { Order: { x: 0, y: 40 }, Payment: { x: 200, y: 0 }, Refund: { x: 0, y: 0 } },
    }
    expect(umlDelta(base, after).filter((c) => c.part === 'element')).toEqual([
      { change: 'changed', part: 'element', label: 'Order' },
      { change: 'moved', part: 'element', label: 'Order' },
      { change: 'changed', part: 'element', label: 'Charge', was: 'Payment' },
      { change: 'added', part: 'element', label: 'Refund' },
      { change: 'removed', part: 'element', label: 'Invoice' },
    ])
  })

  it('does not call a position laid out automatically a move', () => {
    const after = { ...base, layout: { Order: { x: 0, y: 0 } } }
    expect(umlDelta(base, after)).toEqual([])
  })

  it('reads a relation that keeps its kind, label and one end as rewired', () => {
    const after: UmlSpec = {
      ...base,
      relations: [
        { from: 'Order', to: 'Invoice', kind: 'association', label: 'pays' },
        { from: 'Order', to: 'Invoice', kind: 'dependency' },
      ],
    }
    expect(umlDelta(base, after)).toEqual([
      {
        change: 'rewired',
        part: 'relation',
        label: 'Order → Invoice: pays',
        was: 'Order → Payment: pays',
      },
    ])
  })

  it('lists relations added, removed and changed, a repeated one matched once', () => {
    const after: UmlSpec = {
      ...base,
      relations: [
        { from: 'Order', to: 'Payment', kind: 'association', label: 'settles' },
        { from: 'Payment', to: 'Invoice', kind: 'dependency' },
        { from: 'Payment', to: 'Invoice', kind: 'dependency' },
      ],
    }
    expect(umlDelta(base, after)).toEqual([
      {
        change: 'changed',
        part: 'relation',
        label: 'Order → Payment: settles',
        was: 'Order → Payment: pays',
      },
      { change: 'added', part: 'relation', label: 'Payment → Invoice' },
      { change: 'added', part: 'relation', label: 'Payment → Invoice' },
      { change: 'removed', part: 'relation', label: 'Order → Invoice' },
    ])
  })

  it('compares a sequence’s participants and messages, blocks included', () => {
    const before: UmlSpec = {
      kind: 'sequence',
      participants: [{ id: 'C', label: 'Client' }, { id: 'A' }],
      steps: [{ type: 'message', from: 'C', to: 'A', arrow: 'sync', text: 'login()' }],
    }
    const after: UmlSpec = {
      kind: 'sequence',
      participants: [{ id: 'C', label: 'Client' }, { id: 'A' }, { id: 'DB' }],
      steps: [
        { type: 'message', from: 'C', to: 'A', arrow: 'sync', text: 'login()' },
        {
          type: 'block',
          kind: 'opt',
          sections: [
            {
              label: 'cache miss',
              steps: [{ type: 'message', from: 'A', to: 'DB', arrow: 'sync', text: 'find' }],
            },
          ],
        },
      ],
    }
    expect(umlDelta(before, after)).toEqual([
      { change: 'added', part: 'element', label: 'DB' },
      { change: 'added', part: 'step', label: 'A -> DB: find' },
    ])
  })

  it('lists everything as replaced when the kind changed', () => {
    const after: UmlSpec = { kind: 'state', states: [{ id: 'Open' }], transitions: [] }
    expect(umlDelta(base, after).map((c) => `${c.change} ${c.label}`)).toEqual([
      'added Open',
      'removed Order',
      'removed Payment',
      'removed Invoice',
      'removed Order → Payment: pays',
      'removed Order → Invoice',
    ])
  })

  it('lists everything as replaced when the kind changed, even with the same ids', () => {
    const before: UmlSpec = { kind: 'class', classes: [{ id: 'A' }], relations: [] }
    const after: UmlSpec = { kind: 'state', states: [{ id: 'A' }], transitions: [] }
    expect(umlDelta(before, after)).toEqual([
      { change: 'added', part: 'element', label: 'A' },
      { change: 'removed', part: 'element', label: 'A' },
    ])
  })

  it('finds the one message inserted among others between the same participants', () => {
    const say = (text: string) =>
      ({ type: 'message', from: 'C', to: 'A', arrow: 'sync', text }) as const
    const before: UmlSpec = {
      kind: 'sequence',
      participants: [{ id: 'C' }, { id: 'A' }],
      steps: [say('login()'), say('logout()')],
    }
    const after: UmlSpec = { ...before, steps: [say('ping()'), say('login()'), say('logout()')] }
    expect(umlDelta(before, after)).toEqual([
      { change: 'added', part: 'step', label: 'C -> A: ping()' },
    ])
  })

  it('pairs a state’s transitions within their composite, its [*] named start or end', () => {
    const before: UmlSpec = {
      kind: 'state',
      states: [{ id: 'P1' }, { id: 'P2' }, { id: 'X', parent: 'P1' }],
      transitions: [{ from: '[*]', to: 'X', parent: 'P1' }],
    }
    const after: UmlSpec = {
      ...before,
      transitions: [
        { from: '[*]', to: 'X', parent: 'P2' },
        { from: '[*]', to: 'X', parent: 'P1' },
      ],
    }
    expect(umlDelta(before, after)).toEqual([
      { change: 'added', part: 'relation', label: 'Start → X' },
    ])
  })

  it('names an element without a name by its role', () => {
    const before: UmlSpec = {
      kind: 'activity',
      elements: [{ id: 'a1', kind: 'action', label: 'Pay' }],
      relations: [],
    }
    const after: UmlSpec = {
      ...before,
      elements: [...before.elements, { id: 'd_1a2b', kind: 'decision' }],
      relations: [{ from: 'a1', to: 'd_1a2b' }],
    }
    expect(umlDelta(before, after)).toEqual([
      { change: 'added', part: 'element', label: 'Decision' },
      { change: 'added', part: 'relation', label: 'Pay → Decision' },
    ])
  })

  it('lists every part of a view drawn since it was empty as added', () => {
    expect(umlDelta(null, base).map((c) => `${c.change} ${c.label}`)).toEqual([
      'added Order',
      'added Payment',
      'added Invoice',
      'added Order → Payment: pays',
      'added Order → Invoice',
    ])
  })

  it('reads a relation that only changed its kind as changed, with both kinds', () => {
    const after: UmlSpec = {
      ...base,
      relations: [
        { from: 'Order', to: 'Payment', kind: 'association', label: 'pays' },
        { from: 'Order', to: 'Invoice', kind: 'inheritance' },
      ],
    }
    expect(umlDelta(base, after)).toEqual([
      {
        change: 'changed',
        part: 'relation',
        label: 'Order → Invoice (inheritance)',
        was: 'Order → Invoice (dependency)',
      },
    ])
  })

  it("names unnamed elements and kinds in the reader's words", () => {
    const words = {
      role: (role: string) => `«${role}»`,
      kind: (kind: string) => kind.toUpperCase(),
    }
    const after: UmlSpec = {
      ...base,
      relations: [
        { from: 'Order', to: 'Payment', kind: 'association', label: 'pays' },
        { from: 'Order', to: 'Invoice', kind: 'inheritance' },
      ],
    }
    expect(umlDelta(base, after, words)).toEqual([
      {
        change: 'changed',
        part: 'relation',
        label: 'Order → Invoice (INHERITANCE)',
        was: 'Order → Invoice (DEPENDENCY)',
      },
    ])
    const decision: UmlSpec = {
      kind: 'activity',
      elements: [{ id: 'd1', kind: 'decision' }],
      relations: [],
    }
    expect(umlDelta(null, decision, words)).toEqual([
      { change: 'added', part: 'element', label: '«decision»' },
    ])
  })

  it('shows a message whose arrow changed as the step it now is', () => {
    const before: UmlSpec = {
      kind: 'sequence',
      participants: [{ id: 'C' }, { id: 'A' }],
      steps: [{ type: 'message', from: 'C', to: 'A', arrow: 'sync', text: 'login()' }],
    }
    const after: UmlSpec = {
      ...before,
      steps: [{ type: 'message', from: 'C', to: 'A', arrow: 'reply', text: 'login()' }],
    }
    expect(umlDelta(before, after)).toEqual([
      { change: 'changed', part: 'step', label: 'C --> A: login()', was: 'C -> A: login()' },
    ])
  })

  it('lists removed relations in the order the diagram had them', () => {
    const before: UmlSpec = {
      kind: 'class',
      classes: [{ id: 'A' }, { id: 'B' }, { id: 'C' }, { id: 'D' }],
      relations: [
        { from: 'A', to: 'B', kind: 'association', label: 'x' },
        { from: 'C', to: 'D', kind: 'association' },
        { from: 'A', to: 'B', kind: 'association', label: 'y' },
      ],
    }
    expect(umlDelta(before, { ...before, relations: [] }).map((c) => c.label)).toEqual([
      'A → B: x',
      'C → D',
      'A → B: y',
    ])
  })

  it('does not call a first drag a move', () => {
    const after = { ...base, layout: { ...base.layout, Invoice: { x: 400, y: 0 } } }
    expect(umlDelta(base, after)).toEqual([])
  })

  it('follows a label when two relations between the same ends swap their kinds', () => {
    const before: UmlSpec = {
      kind: 'class',
      classes: [{ id: 'A' }, { id: 'B' }],
      relations: [
        { from: 'A', to: 'B', kind: 'association', label: 'x' },
        { from: 'A', to: 'B', kind: 'dependency', label: 'y' },
      ],
    }
    const after: UmlSpec = {
      ...before,
      relations: [
        { from: 'A', to: 'B', kind: 'dependency', label: 'x' },
        { from: 'A', to: 'B', kind: 'association', label: 'y' },
      ],
    }
    expect(umlDelta(before, after)).toEqual([
      {
        change: 'changed',
        part: 'relation',
        label: 'A → B: x (dependency)',
        was: 'A → B: x (association)',
      },
      {
        change: 'changed',
        part: 'relation',
        label: 'A → B: y (association)',
        was: 'A → B: y (dependency)',
      },
    ])
  })

  it('names a guard and a keyword as umlParts does', () => {
    const activity: UmlSpec = {
      kind: 'activity',
      elements: [
        { id: 'a', kind: 'action', label: 'Check' },
        { id: 'b', kind: 'action', label: 'Ship' },
      ],
      relations: [],
    }
    expect(
      umlDelta(activity, { ...activity, relations: [{ from: 'a', to: 'b', label: 'paid' }] }),
    ).toEqual([{ change: 'added', part: 'relation', label: 'Check → Ship: [paid]' }])

    const usecase: UmlSpec = {
      kind: 'usecase',
      elements: [
        { id: 'o', kind: 'usecase', label: 'Order' },
        { id: 'p', kind: 'usecase', label: 'Pay' },
      ],
      relations: [],
    }
    expect(
      umlDelta(usecase, { ...usecase, relations: [{ from: 'o', to: 'p', kind: 'include' }] }),
    ).toEqual([{ change: 'added', part: 'relation', label: 'Order → Pay: «include»' }])
  })

  it('does not compare the positions of an element moved to another frame', () => {
    const before: UmlSpec = {
      kind: 'package',
      elements: [
        { id: 'P1', kind: 'package' },
        { id: 'P2', kind: 'package' },
        { id: 'C', kind: 'class', parent: 'P1' },
      ],
      relations: [],
      layout: { C: { x: 0, y: 0 } },
    }
    const after: UmlSpec = {
      ...before,
      elements: [
        { id: 'P1', kind: 'package' },
        { id: 'P2', kind: 'package' },
        { id: 'C', kind: 'class', parent: 'P2' },
      ],
      layout: { C: { x: 40, y: 0 } },
    }
    expect(umlDelta(before, after)).toEqual([{ change: 'changed', part: 'element', label: 'C' }])
  })

  it('does not read an unnamed relation moved to another end as rewired', () => {
    const after: UmlSpec = {
      ...base,
      relations: [
        { from: 'Order', to: 'Payment', kind: 'association', label: 'pays' },
        { from: 'Payment', to: 'Invoice', kind: 'dependency' },
      ],
    }
    expect(umlDelta(base, after).map((c) => `${c.change} ${c.label}`)).toEqual([
      'added Payment → Invoice',
      'removed Order → Invoice',
    ])
  })
})
