import { describe, expect, it } from 'vitest'
import { parsePlantUml, toPlantUml, type UmlSpec } from './index.ts'
import { escapePlantText, unescapePlantText } from './uml-plantuml-escape.ts'

/** What PlantUML's preprocessor would act on, written as a title or a label could hold it. */
const HOSTILE = [
  "%getenv('PUML_PROBE')",
  "%load_json('/etc/hostname')",
  "%file_exists('/etc/hostname')",
  '%date()',
  '!include /etc/hostname',
  '!includeurl https://localhost/x',
  '!define X Y',
  '!function $f() !return 1',
  '100% done!',
  'typed &#37;getenv and &#33; and &#38;',
] as const

/**
 * Hostile texts the writers or readers change for other reasons: `"` becomes `'` in quotes, a
 * line break is flattened, blanks around a text are trimmed.
 */
const ALSO_HOSTILE = [
  '%getenv("PUML_PROBE")',
  '  !include /etc/hostname',
  'a\r!include /etc/hostname',
  'a\n!include /etc/hostname',
  'a\r\n  !include /etc/hostname',
] as const

/** True when PlantUML's preprocessor would act on a line of `text`, other than our C4 include. */
function preprocessed(text: string): string[] {
  return text
    .split(/\r\n|\r|\n/)
    .filter((line) => line.includes('%') || /^[\s\p{Cc}]*!(?!include <C4\/)/u.test(line))
}

interface Position {
  /** The diagram with `text` in that position. */
  write: (text: string) => UmlSpec
  /** The text read back from the same position. */
  read: (diagram: UmlSpec) => unknown
}

const at = (diagram: UmlSpec | null, path: readonly (string | number)[]): unknown =>
  path.reduce<unknown>(
    (value, key) => (value as Record<string | number, unknown> | undefined)?.[key],
    diagram,
  )
const reading =
  (...path: (string | number)[]) =>
  (diagram: UmlSpec) =>
    at(diagram, path)

const message = { type: 'message', from: 'A', to: 'B', text: 'hi', arrow: 'sync' } as const
const pair = <const K extends string>(kind: K) => [
  { id: 'a', kind },
  { id: 'b', kind },
]

/** Every place a writer puts a text that reads back, by diagram kind. */
const POSITIONS: Record<string, Position> = {
  'class title': {
    write: (s) => ({ kind: 'class', title: s, classes: [{ id: 'A' }], relations: [] }),
    read: reading('title'),
  },
  'class label': {
    write: (s) => ({ kind: 'class', classes: [{ id: 'A', label: s }], relations: [] }),
    read: reading('classes', 0, 'label'),
  },
  'class member': {
    write: (s) => ({
      kind: 'class',
      classes: [{ id: 'A', attributes: [{ text: s }] }],
      relations: [],
    }),
    // A member with parentheses reads back as a method.
    read: (d) => {
      const cls = d.kind === 'class' ? d.classes[0] : undefined
      return [...(cls?.attributes ?? []), ...(cls?.methods ?? [])][0]?.text
    },
  },
  'class relation': {
    write: (s) => ({
      kind: 'class',
      classes: [{ id: 'A' }, { id: 'B' }],
      relations: [{ from: 'A', to: 'B', kind: 'association', label: s }],
    }),
    read: reading('relations', 0, 'label'),
  },
  'class note': {
    write: (s) => ({
      kind: 'class',
      classes: [{ id: 'A' }],
      relations: [],
      notes: [{ text: s, for: 'A' }],
    }),
    read: reading('notes', 0, 'text'),
  },
  'state title': {
    write: (s) => ({ kind: 'state', title: s, states: [{ id: 'A' }], transitions: [] }),
    read: reading('title'),
  },
  'state label': {
    write: (s) => ({ kind: 'state', states: [{ id: 'A', label: s }], transitions: [] }),
    read: reading('states', 0, 'label'),
  },
  'state description': {
    write: (s) => ({ kind: 'state', states: [{ id: 'A', description: s }], transitions: [] }),
    read: reading('states', 0, 'description'),
  },
  'state transition': {
    write: (s) => ({
      kind: 'state',
      states: [{ id: 'A' }, { id: 'B' }],
      transitions: [{ from: 'A', to: 'B', label: s }],
    }),
    read: reading('transitions', 0, 'label'),
  },
  'sequence title': {
    write: (s) => ({
      kind: 'sequence',
      title: s,
      participants: [{ id: 'A' }, { id: 'B' }],
      steps: [message],
    }),
    read: reading('title'),
  },
  'sequence participant': {
    write: (s) => ({
      kind: 'sequence',
      participants: [{ id: 'A', label: s }, { id: 'B' }],
      steps: [message],
    }),
    read: reading('participants', 0, 'label'),
  },
  'sequence message': {
    write: (s) => ({
      kind: 'sequence',
      participants: [{ id: 'A' }, { id: 'B' }],
      steps: [{ ...message, text: s }],
    }),
    read: reading('steps', 0, 'text'),
  },
  'sequence note': {
    write: (s) => ({
      kind: 'sequence',
      participants: [{ id: 'A' }, { id: 'B' }],
      steps: [message, { type: 'note', position: 'over', participants: ['A'], text: s }],
    }),
    read: reading('steps', 1, 'text'),
  },
  'sequence block': {
    write: (s) => ({
      kind: 'sequence',
      participants: [{ id: 'A' }, { id: 'B' }],
      steps: [{ type: 'block', kind: 'alt', sections: [{ label: s, steps: [message] }] }],
    }),
    read: reading('steps', 0, 'sections', 0, 'label'),
  },
  'er title': {
    write: (s) => ({ kind: 'er', title: s, entities: [{ id: 'A' }], relations: [] }),
    read: reading('title'),
  },
  'er label': {
    write: (s) => ({ kind: 'er', entities: [{ id: 'A', label: s }], relations: [] }),
    read: reading('entities', 0, 'label'),
  },
  'er relation': {
    write: (s) => ({
      kind: 'er',
      entities: [{ id: 'A' }, { id: 'B' }],
      relations: [
        {
          from: 'A',
          to: 'B',
          fromCardinality: 'exactlyOne',
          toCardinality: 'zeroOrMore',
          label: s,
        },
      ],
    }),
    read: reading('relations', 0, 'label'),
  },
  'c4 title': {
    write: (s) => ({
      kind: 'c4',
      level: 'context',
      title: s,
      elements: [{ id: 'a', kind: 'person', label: 'A' }],
      relations: [],
    }),
    read: reading('title'),
  },
  'c4 label': {
    write: (s) => ({
      kind: 'c4',
      level: 'context',
      elements: [{ id: 'a', kind: 'person', label: s }],
      relations: [],
    }),
    read: reading('elements', 0, 'label'),
  },
  'c4 description': {
    write: (s) => ({
      kind: 'c4',
      level: 'context',
      elements: [{ id: 'a', kind: 'system', label: 'A', description: s }],
      relations: [],
    }),
    read: reading('elements', 0, 'description'),
  },
  'c4 technology': {
    write: (s) => ({
      kind: 'c4',
      level: 'container',
      elements: [{ id: 'a', kind: 'container', label: 'A', technology: s }],
      relations: [],
    }),
    read: reading('elements', 0, 'technology'),
  },
  'c4 boundary': {
    write: (s) => ({
      kind: 'c4',
      level: 'context',
      elements: [{ id: 'a', kind: 'system', label: 'A', boundary: 'b' }],
      boundaries: [{ id: 'b', label: s }],
      relations: [],
    }),
    read: reading('boundaries', 0, 'label'),
  },
  'c4 relation': {
    write: (s) => ({
      kind: 'c4',
      level: 'context',
      elements: [
        { id: 'a', kind: 'system', label: 'A' },
        { id: 'b', kind: 'system', label: 'B' },
      ],
      relations: [{ from: 'a', to: 'b', label: s, technology: s }],
    }),
    read: (d) => [at(d, ['relations', 0, 'label']), at(d, ['relations', 0, 'technology'])],
  },
  'usecase title': {
    write: (s) => ({
      kind: 'usecase',
      title: s,
      elements: [{ id: 'a', kind: 'usecase', label: 'Pay' }],
      relations: [],
    }),
    read: reading('title'),
  },
  'usecase label': {
    write: (s) => ({
      kind: 'usecase',
      elements: [{ id: 'a', kind: 'usecase', label: s }],
      relations: [],
    }),
    read: reading('elements', 0, 'label'),
  },
  'usecase relation': {
    write: (s) => ({
      kind: 'usecase',
      elements: [
        { id: 'a', kind: 'actor' },
        { id: 'b', kind: 'usecase', label: 'Pay' },
      ],
      relations: [{ from: 'a', to: 'b', label: s }],
    }),
    read: reading('relations', 0, 'label'),
  },
  'usecase note': {
    write: (s) => ({
      kind: 'usecase',
      elements: [{ id: 'a', kind: 'usecase', label: 'Pay' }],
      relations: [],
      notes: [{ text: s, for: 'a' }],
    }),
    read: reading('notes', 0, 'text'),
  },
  'deployment title': {
    write: (s) => ({ kind: 'deployment', title: s, elements: pair('node'), relations: [] }),
    read: reading('title'),
  },
  'deployment label': {
    write: (s) => ({
      kind: 'deployment',
      elements: [{ id: 'a', kind: 'node', label: s }],
      relations: [],
    }),
    read: reading('elements', 0, 'label'),
  },
  'deployment relation': {
    write: (s) => ({
      kind: 'deployment',
      elements: pair('node'),
      relations: [{ from: 'a', to: 'b', label: s }],
    }),
    read: reading('relations', 0, 'label'),
  },
  'deployment note': {
    write: (s) => ({
      kind: 'deployment',
      elements: pair('node'),
      relations: [],
      notes: [{ text: s, for: 'a' }],
    }),
    read: reading('notes', 0, 'text'),
  },
  'component title': {
    write: (s) => ({ kind: 'component', title: s, elements: pair('component'), relations: [] }),
    read: reading('title'),
  },
  'component label': {
    write: (s) => ({
      kind: 'component',
      elements: [{ id: 'a', kind: 'component', label: s }],
      relations: [],
    }),
    read: reading('elements', 0, 'label'),
  },
  'component relation': {
    write: (s) => ({
      kind: 'component',
      elements: pair('component'),
      relations: [{ from: 'a', to: 'b', label: s }],
    }),
    read: reading('relations', 0, 'label'),
  },
  'component note': {
    write: (s) => ({
      kind: 'component',
      elements: pair('component'),
      relations: [],
      notes: [{ text: s, for: 'a' }],
    }),
    read: reading('notes', 0, 'text'),
  },
  'package title': {
    write: (s) => ({ kind: 'package', title: s, elements: pair('package'), relations: [] }),
    read: reading('title'),
  },
  'package label': {
    write: (s) => ({
      kind: 'package',
      elements: [{ id: 'a', kind: 'package', label: s }],
      relations: [],
    }),
    read: reading('elements', 0, 'label'),
  },
  'package relation': {
    write: (s) => ({
      kind: 'package',
      elements: pair('package'),
      relations: [{ from: 'a', to: 'b', label: s }],
    }),
    read: reading('relations', 0, 'label'),
  },
  'package note': {
    write: (s) => ({
      kind: 'package',
      elements: pair('package'),
      relations: [],
      notes: [{ text: s, for: 'a' }],
    }),
    read: reading('notes', 0, 'text'),
  },
}

/** Places whose text is written but not read back as it was, whatever it holds. */
const WRITE_ONLY: Record<string, (text: string) => UmlSpec> = {
  'class stereotype': (s) => ({
    kind: 'class',
    classes: [{ id: 'A', stereotype: s }],
    relations: [],
  }),
  'class cardinality': (s) => ({
    kind: 'class',
    classes: [{ id: 'A' }, { id: 'B' }],
    relations: [{ from: 'A', to: 'B', kind: 'association', fromCardinality: s, toCardinality: s }],
  }),
  'class floating note': (s) => ({
    kind: 'class',
    classes: [{ id: 'A' }],
    relations: [],
    notes: [{ text: s }],
  }),
  'er attribute': (s) => ({
    kind: 'er',
    entities: [{ id: 'A', attributes: [{ name: s, type: s }] }],
    relations: [],
  }),
  'usecase include': (s) => ({
    kind: 'usecase',
    elements: [
      { id: 'a', kind: 'usecase' },
      { id: 'b', kind: 'usecase' },
    ],
    relations: [{ from: 'a', to: 'b', kind: 'include', label: s }],
  }),
  'deployment stereotype': (s) => ({
    kind: 'deployment',
    elements: [{ id: 'a', kind: 'node', stereotype: s }],
    relations: [],
  }),
  'component stereotype': (s) => ({
    kind: 'component',
    elements: [{ id: 'a', kind: 'component', stereotype: s }],
    relations: [],
  }),
  'activity title': (s) => ({
    kind: 'activity',
    title: s,
    elements: [
      { id: 's', kind: 'start' },
      { id: 'x', kind: 'action', label: 'Do' },
    ],
    relations: [{ from: 's', to: 'x' }],
  }),
  'activity action and guard': (s) => ({
    kind: 'activity',
    elements: [
      { id: 's', kind: 'start' },
      { id: 'x', kind: 'action', label: s },
    ],
    relations: [{ from: 's', to: 'x', label: s }],
  }),
  'sequence ids': (s) => ({
    kind: 'sequence',
    participants: [{ id: s }, { id: 'B' }],
    steps: [{ ...message, from: s }],
  }),
}

const EVERY_PLACE = [
  ...Object.entries(POSITIONS).map(([name, p]) => [name, p.write] as const),
  ...Object.entries(WRITE_ONLY),
]

describe('PlantUML preprocessor syntax in texts', () => {
  it.each(
    EVERY_PLACE.flatMap(([name, write]) =>
      [...HOSTILE, ...ALSO_HOSTILE].map((text) => [name, text, write] as const),
    ),
  )('writes %s holding %j so that PlantUML evaluates nothing', (_name, text, write) => {
    expect(preprocessed(toPlantUml(write(text)))).toEqual([])
  })

  it.each(
    Object.entries(POSITIONS).flatMap(([name, position]) =>
      HOSTILE.map((text) => [name, text, position] as const),
    ),
  )('reads %s holding %j back as it was', (_name, text, position) => {
    const result = parsePlantUml(toPlantUml(position.write(text)))
    expect(result.problems.filter((p) => p.severity === 'error')).toEqual([])
    const diagram = result.diagram
    if (!diagram) throw new Error('nothing read')
    const expected = position.read(position.write(text))
    expect(position.read(diagram)).toEqual(expected)
  })

  it('keeps the layout of an element whose id needed escaping', () => {
    const diagram: UmlSpec = {
      kind: 'class',
      classes: [{ id: '%x' }],
      relations: [],
      layout: { '%x': { x: 1, y: 2 } },
    }
    const text = toPlantUml(diagram)
    expect(text).toContain('class &#37;x')
    expect(text).toContain(`' coreloom-layout {"%x":{"x":1,"y":2}}`)
  })
})

describe('escapePlantText', () => {
  it('encodes `%`, a `!` that starts a line and `&#`, and nothing else', () => {
    expect(escapePlantText('%getenv("A")')).toBe('&#37;getenv("A")')
    expect(escapePlantText(' \t!include x')).toBe(' \t&#33;include x')
    expect(escapePlantText('a\n!b\r!c\r\n!d')).toBe('a\n&#33;b\n&#33;c\n&#33;d')
    expect(escapePlantText('Hello! & you')).toBe('Hello! & you')
    expect(escapePlantText('&#37;')).toBe('&#38;#37;')
  })

  it.each([...HOSTILE, '', '&#38;#37;', '&&##%%!!'])('turns %j back into itself', (text) => {
    expect(unescapePlantText(escapePlantText(text))).toBe(text)
  })

  it('reads the references PlantUML shows as `%`, `!` and `&` in text written by hand', () => {
    expect(unescapePlantText('&#37;date() &#33;x &#38;y &#65;')).toBe('%date() !x &y &#65;')
  })
})
