import { describe, expect, it } from 'vitest'
import { parseMermaid, parsePlantUml, toMermaid, type UmlSpec } from './index.ts'
import { parseMember } from './uml-mermaid-class.ts'
import { escapeMermaidText, unescapeMermaidText } from './uml-mermaid-escape.ts'

/** Texts our reader or Mermaid would cut, drop or show as something else if written as they are. */
const HOSTILE = [
  'x %% y',
  '%% y',
  'x %%',
  '%%',
  '%%%',
  'x%%%%y',
  '100% of 50%% done%',
  "%%{init: {'theme': 'dark'}}%%",
  'x %%{wrap}%% y',
  "%% coreloom-layout {'A':{'x':1,'y':2}}",
  'x #37; y',
  '#37;',
  '#37;#37;',
  'x #37;%% y',
  'x #35;37#59; y',
  'x #35;35;37#59; y',
  // After the `#` of a protected member, these would read as an entity code.
  '37;x',
  '37;',
  '35; x',
  '35;37#59;',
  'x #35;37; #59; y',
] as const

/** Texts with nothing to escape: written byte for byte as they are. */
const PLAIN = [
  '100% done',
  '% x %',
  '50 % % off',
  '#35;',
  '#59;',
  '#9829;',
  '#3',
  'a & b; c',
] as const

interface Position {
  /** The diagram with `text` in that position. */
  write: (text: string) => UmlSpec
  /** Where the text is in the diagram. */
  path: readonly (string | number)[]
}

const at = (diagram: UmlSpec | null, path: readonly (string | number)[]): unknown =>
  path.reduce<unknown>(
    (value, key) => (value as Record<string | number, unknown> | undefined)?.[key],
    diagram,
  )

const message = { type: 'message', from: 'A', to: 'B', text: 'hi', arrow: 'sync' } as const
const AB = [{ id: 'A' }, { id: 'B' }]
const system = (id: string) => ({ id, kind: 'system' as const, label: id.toUpperCase() })
const c4 = (rest: object): UmlSpec => ({
  kind: 'c4',
  level: 'container',
  elements: [system('a'), system('b')],
  relations: [],
  ...rest,
})
const activity = (rest: object): UmlSpec => ({
  kind: 'activity',
  elements: [
    { id: 'x', kind: 'action' },
    { id: 'y', kind: 'action' },
  ],
  relations: [],
  ...rest,
})
const activityNode = (kind: string): Position => ({
  write: (s) => activity({ elements: [{ id: 'x', kind, label: s }] }),
  path: ['elements', 0, 'label'],
})
const sequence = (rest: object): UmlSpec => ({
  kind: 'sequence',
  participants: AB,
  steps: [message],
  ...rest,
})

/**
 * The free texts a Mermaid writer writes, by diagram kind. Ids, ER attribute types and names, and
 * class namespaces are names our reader takes no `%` in: see their own tests below.
 */
const POSITIONS: Record<string, Position> = {
  'class title': {
    write: (s) => ({ kind: 'class', title: s, classes: [{ id: 'A' }], relations: [] }),
    path: ['title'],
  },
  'class label': {
    write: (s) => ({ kind: 'class', classes: [{ id: 'A', label: s }], relations: [] }),
    path: ['classes', 0, 'label'],
  },
  'class generic': {
    write: (s) => ({ kind: 'class', classes: [{ id: 'A', generic: s }], relations: [] }),
    path: ['classes', 0, 'generic'],
  },
  'class stereotype': {
    write: (s) => ({ kind: 'class', classes: [{ id: 'A', stereotype: s }], relations: [] }),
    path: ['classes', 0, 'stereotype'],
  },
  'class attribute': {
    write: (s) => ({
      kind: 'class',
      classes: [{ id: 'A', attributes: [{ text: s }] }],
      relations: [],
    }),
    path: ['classes', 0, 'attributes', 0, 'text'],
  },
  'class protected attribute': {
    write: (s) => ({
      kind: 'class',
      classes: [{ id: 'A', attributes: [{ text: s, visibility: 'protected' }] }],
      relations: [],
    }),
    path: ['classes', 0, 'attributes', 0, 'text'],
  },
  'class static protected attribute': {
    write: (s) => ({
      kind: 'class',
      classes: [{ id: 'A', attributes: [{ text: s, visibility: 'protected', static: true }] }],
      relations: [],
    }),
    path: ['classes', 0, 'attributes', 0, 'text'],
  },
  'class method': {
    write: (s) => ({
      kind: 'class',
      classes: [{ id: 'A', methods: [{ text: `${s} run()`, visibility: 'public' }] }],
      relations: [],
    }),
    path: ['classes', 0, 'methods', 0, 'text'],
  },
  'class relation': {
    write: (s) => ({
      kind: 'class',
      classes: AB,
      relations: [{ from: 'A', to: 'B', kind: 'association', label: s }],
    }),
    path: ['relations', 0, 'label'],
  },
  'class cardinality': {
    write: (s) => ({
      kind: 'class',
      classes: AB,
      relations: [{ from: 'A', to: 'B', kind: 'association', toCardinality: s }],
    }),
    path: ['relations', 0, 'toCardinality'],
  },
  'class note': {
    write: (s) => ({
      kind: 'class',
      classes: [{ id: 'A' }],
      relations: [],
      notes: [{ text: `${s}\n${s}`, for: 'A' }],
    }),
    path: ['notes', 0, 'text'],
  },
  'class floating note': {
    write: (s) => ({
      kind: 'class',
      classes: [{ id: 'A' }],
      relations: [],
      notes: [{ text: s }],
    }),
    path: ['notes', 0, 'text'],
  },
  'state title': {
    write: (s) => ({ kind: 'state', title: s, states: [{ id: 'A' }], transitions: [] }),
    path: ['title'],
  },
  'state label': {
    write: (s) => ({ kind: 'state', states: [{ id: 'A', label: s }], transitions: [] }),
    path: ['states', 0, 'label'],
  },
  'state description': {
    write: (s) => ({
      kind: 'state',
      states: [{ id: 'A', description: `${s}\n${s}` }],
      transitions: [],
    }),
    path: ['states', 0, 'description'],
  },
  'state transition': {
    write: (s) => ({
      kind: 'state',
      states: AB,
      transitions: [{ from: 'A', to: 'B', label: s }],
    }),
    path: ['transitions', 0, 'label'],
  },
  'state note': {
    write: (s) => ({
      kind: 'state',
      states: [{ id: 'A' }],
      transitions: [],
      notes: [{ text: s, for: 'A' }],
    }),
    path: ['notes', 0, 'text'],
  },
  'state note of several lines': {
    write: (s) => ({
      kind: 'state',
      states: [{ id: 'A' }],
      transitions: [],
      notes: [{ text: `${s}\n${s}`, for: 'A' }],
    }),
    path: ['notes', 0, 'text'],
  },
  'sequence title': { write: (s) => sequence({ title: s }), path: ['title'] },
  'sequence participant': {
    write: (s) => sequence({ participants: [{ id: 'A', label: s }, { id: 'B' }] }),
    path: ['participants', 0, 'label'],
  },
  'sequence message': {
    write: (s) => sequence({ steps: [{ ...message, text: `${s}\n${s}` }] }),
    path: ['steps', 0, 'text'],
  },
  'sequence note': {
    write: (s) =>
      sequence({ steps: [{ type: 'note', position: 'over', participants: ['A'], text: s }] }),
    path: ['steps', 0, 'text'],
  },
  'sequence block': {
    write: (s) =>
      sequence({
        steps: [{ type: 'block', kind: 'alt', sections: [{ label: s, steps: [message] }] }],
      }),
    path: ['steps', 0, 'sections', 0, 'label'],
  },
  'sequence second section': {
    write: (s) =>
      sequence({
        steps: [
          {
            type: 'block',
            kind: 'par',
            sections: [
              { label: 'one', steps: [message] },
              { label: s, steps: [message] },
            ],
          },
        ],
      }),
    path: ['steps', 0, 'sections', 1, 'label'],
  },
  'er title': {
    write: (s) => ({ kind: 'er', title: s, entities: [{ id: 'A' }], relations: [] }),
    path: ['title'],
  },
  'er label': {
    write: (s) => ({ kind: 'er', entities: [{ id: 'A', label: s }], relations: [] }),
    path: ['entities', 0, 'label'],
  },
  'er attribute comment': {
    write: (s) => ({
      kind: 'er',
      entities: [{ id: 'A', attributes: [{ type: 'int', name: 'n', comment: s }] }],
      relations: [],
    }),
    path: ['entities', 0, 'attributes', 0, 'comment'],
  },
  'er relation': {
    write: (s) => ({
      kind: 'er',
      entities: AB,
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
    path: ['relations', 0, 'label'],
  },
  'c4 title': { write: (s) => c4({ title: s }), path: ['title'] },
  'c4 label': {
    write: (s) => c4({ elements: [{ ...system('a'), label: s }] }),
    path: ['elements', 0, 'label'],
  },
  'c4 description': {
    write: (s) => c4({ elements: [{ ...system('a'), description: s }] }),
    path: ['elements', 0, 'description'],
  },
  'c4 technology': {
    write: (s) => c4({ elements: [{ id: 'a', kind: 'container', label: 'A', technology: s }] }),
    path: ['elements', 0, 'technology'],
  },
  'c4 boundary': {
    write: (s) =>
      c4({ elements: [{ ...system('a'), boundary: 'z' }], boundaries: [{ id: 'z', label: s }] }),
    path: ['boundaries', 0, 'label'],
  },
  'c4 relation': {
    write: (s) => c4({ relations: [{ from: 'a', to: 'b', label: s }] }),
    path: ['relations', 0, 'label'],
  },
  'c4 relation technology': {
    write: (s) => c4({ relations: [{ from: 'a', to: 'b', label: 'r', technology: s }] }),
    path: ['relations', 0, 'technology'],
  },
  'activity title': { write: (s) => activity({ title: s }), path: ['title'] },
  'activity action': activityNode('action'),
  'activity decision': activityNode('decision'),
  'activity merge read as a decision': activityNode('merge'),
  'activity partition': activityNode('partition'),
  'activity guard': {
    write: (s) => activity({ relations: [{ from: 'x', to: 'y', label: s }] }),
    path: ['relations', 0, 'label'],
  },
}

/** Mermaid's `@{ shape: …, label: … }`, whose reader stops at the first `}` whatever the text. */
const SHAPE_DATA: Record<string, Position> = {
  'activity start': activityNode('start'),
  'activity end': activityNode('end'),
  'activity flow end': activityNode('flowEnd'),
  'activity fork': activityNode('fork'),
  'activity join': activityNode('join'),
}

/** The kinds Mermaid lacks, written as a flowchart. */
const AS_FLOWCHART = (['usecase', 'component', 'deployment', 'package'] as const).map((kind) => {
  const node = {
    usecase: 'usecase',
    component: 'component',
    deployment: 'node',
    package: 'package',
  }[kind]
  const write = (s: string) =>
    ({
      kind,
      title: s,
      elements: [
        { id: 'a', kind: node, label: s },
        { id: 'b', kind: node },
      ],
      relations: [{ from: 'a', to: 'b', label: s }],
    }) as UmlSpec
  return [kind, write] as const
})

/** What our Mermaid reader reads, without a single problem. */
function read(text: string): UmlSpec {
  const { diagram, problems } = parseMermaid(text)
  expect(problems).toEqual([])
  if (!diagram) throw new Error('nothing read')
  return diagram
}

const cases = (positions: Record<string, Position>, texts: readonly string[]) =>
  Object.entries(positions).flatMap(([name, position]) =>
    texts.map((text) => [name, text, position] as const),
  )

describe('`%%` and `#37;` in Mermaid texts', () => {
  it.each([
    ...cases(POSITIONS, HOSTILE),
    ...cases(
      SHAPE_DATA,
      HOSTILE.filter((text) => !text.includes('}')),
    ),
  ])('reads %s holding %j back as it was', (_name, text, { write, path }) => {
    const diagram = write(text)
    expect(at(read(toMermaid(diagram)), path)).toBe(at(diagram, path))
  })

  it.each(
    AS_FLOWCHART.flatMap(([kind, write]) => HOSTILE.map((text) => [kind, text, write] as const)),
  )('reads a %s diagram holding %j back as a flowchart', (_kind, text, write) => {
    expect(read(toMermaid(write(text)))).toMatchObject({
      title: text,
      elements: [{ label: text }, {}],
      relations: [{ label: text }],
    })
  })

  it.each(
    cases({ ...POSITIONS, ...SHAPE_DATA }, HOSTILE),
  )('writes %s holding %j with no directive and no line Mermaid drops', (_name, text, {
    write,
  }) => {
    const body = toMermaid(write(text)).replace(/^---\n.*\n---\n/, '')
    expect(body).not.toMatch(/%%\{/)
    expect(body).not.toMatch(/^\s*%%/m)
  })

  it.each(
    cases({ ...POSITIONS, ...SHAPE_DATA }, PLAIN),
  )('writes %s holding %j as it is', (_name, text, { write }) => {
    const marker = 'MARKER'
    expect(toMermaid(write(text))).toBe(toMermaid(write(marker)).replaceAll(marker, text))
  })

  it('keeps `%%` in a C4 element, where Mermaid shows entity codes undecoded', () => {
    const element = { id: 'a', kind: 'container', label: 'a %% b', technology: 'c %% d' }
    expect(toMermaid(c4({ elements: [{ ...element, description: 'e %% f' }] }))).toContain(
      'Container(a, "a %% b", "c %% d", "e %% f")',
    )
  })

  it('writes a front-matter title without entity codes, quoted when it starts with `%%`', () => {
    const titled = (title: string) => toMermaid(sequence({ title })).split('\n')[1]
    expect(titled('a %% b#37;')).toBe('title: a %% b#37;')
    expect(titled('%% a "b" \\ c')).toBe('title: "%% a \\"b\\" \\\\ c"')
    expect(read(toMermaid(sequence({ title: '%% a "b" \\ c' })))).toMatchObject({
      title: '%% a "b" \\ c',
    })
    const separated = '%% a "b" \\ c\u2028d'
    expect(read(toMermaid(sequence({ title: separated })))).toMatchObject({ title: separated })
  })
})

describe('a protected member that starts like an entity code', () => {
  const protectedMember = (text: string): UmlSpec => ({
    kind: 'class',
    classes: [{ id: 'A', attributes: [{ text, visibility: 'protected' }] }],
    relations: [],
  })

  it.each(['37;x', '37;', '35; x', '35;37#59;'])('keeps %j and its visibility', (text) => {
    const written = toMermaid(protectedMember(text))
    expect(written).toContain(`    # ${text}\n`)
    expect(read(written)).toEqual(protectedMember(text))
  })

  it('puts no space after the sign of any other member', () => {
    expect(toMermaid(protectedMember('9829;x'))).toContain('    #9829;x\n')
  })

  it('stays protected when typed as a member, where nothing is an entity code', () => {
    expect(parseMember('#37;x')).toEqual({ text: '37;x', visibility: 'protected' })
  })
})

describe('the reproductions of the bug', () => {
  it('keeps a relation label read from PlantUML', () => {
    const plant = '@startuml\nclass A\nclass B\nA --> B : x &#37;&#37; y\n@enduml'
    const { diagram } = parsePlantUml(plant)
    if (!diagram) throw new Error('nothing read')
    expect(read(toMermaid(diagram))).toMatchObject({ relations: [{ label: 'x %% y' }] })
  })

  it('keeps a class note', () => {
    const notes = [{ text: '%% z', for: 'A' }]
    const text = toMermaid({ kind: 'class', classes: [{ id: 'A' }], relations: [], notes })
    expect(text).toContain('note for A "#37;#37; z"')
    expect(read(text)).toMatchObject({ notes })
  })

  it('keeps a state description', () => {
    const states = [{ id: 'A', description: '%% desc' }]
    const text = toMermaid({ kind: 'state', states, transitions: [{ from: '[*]', to: 'A' }] })
    expect(read(text)).toMatchObject({ states })
  })
})

describe('ids and the layout line', () => {
  it('keeps C4 ids, their links and their positions', () => {
    const diagram = c4({
      elements: [system('c%d'), { ...system('a%%b'), boundary: 'z%%' }],
      boundaries: [{ id: 'z%%', label: 'Z' }],
      relations: [{ from: 'a%%b', to: 'c%d', label: 'uses' }],
      layout: { 'a%%b': { x: 1, y: 2 }, 'c%d': { x: 3, y: 4 } },
    })
    const text = toMermaid(diagram)
    expect(text).toContain('\n%% coreloom-layout {"a%%b":{"x":1,"y":2},"c%d":{"x":3,"y":4}}\n')
    expect(read(text)).toEqual(diagram)
  })

  it('keeps a sequence participant declared with such an id', () => {
    const participants = [{ id: 'a%%b', label: 'A' }]
    expect(read(toMermaid(sequence({ participants, steps: [] })))).toMatchObject({ participants })
  })

  const flow = (id: string) =>
    activity({
      elements: [
        { id: 'p%%q', kind: 'partition', label: 'P' },
        { id, kind: 'action', label: 'Do', parent: 'p%%q' },
        { id: 'c', kind: 'action', label: 'C' },
      ],
      relations: [{ from: id, to: 'c' }],
    })

  it('writes flowchart ids as they are: Mermaid draws them, and refuses an entity code', () => {
    const text = toMermaid(flow('a%%b'))
    expect(text).toContain('  subgraph p%%q["P"]\n    a%%b("Do")\n')
    expect(text).toContain('  a%%b --> c')
    // Our reader takes no `%` in a flowchart id: it stops at the `%%`.
    expect(parseMermaid(text).diagram).toMatchObject({ elements: [{ id: 'p' }, { id: 'a' }, {}] })
  })

  it('writes no directive from a flowchart id', () => {
    const text = toMermaid(flow("a%%{init: {'theme': 'forest'}}%%"))
    expect(text).not.toContain('%%{')
    expect(parseMermaid(text).problems).toContainEqual(expect.objectContaining({ code: 'syntax' }))
  })

  it.each([
    'usecase',
    'component',
    'deployment',
    'package',
  ] as const)('writes the ids of a %s diagram as they are', (kind) => {
    const elements = [{ id: 'a%%b', kind: kind === 'deployment' ? 'node' : kind, label: 'x %% y' }]
    expect(toMermaid({ kind, elements, relations: [] } as UmlSpec)).toContain(
      kind === 'package' ? '  subgraph a%%b["x #37;#37; y"]' : '  a%%b("x #37;#37; y")',
    )
  })

  it('writes no directive from the layout line, and reads its ids back', () => {
    const id = "%%%{init: {'theme': 'forest'}}%%"
    const diagram = c4({ elements: [system('b'), system(id)], layout: { [id]: { x: 1, y: 2 } } })
    const text = toMermaid(diagram)
    expect(text).toContain('\n%% coreloom-layout {"%%%\\u007binit: ')
    expect(text).not.toContain('%%{')
    expect(read(text)).toEqual(diagram)
    // A key that names no element is written too.
    const stray = c4({ layout: { [id]: { x: 1, y: 2 } } })
    expect(toMermaid(stray)).not.toContain('%%{')
  })

  it('loses, with a problem, a name that cannot hold `%`', () => {
    const problems = (diagram: UmlSpec) => parseMermaid(toMermaid(diagram)).problems
    const syntax = expect.objectContaining({ code: 'syntax' })
    const attributes = [{ type: 'int%%', name: 'n' }]
    expect(problems({ kind: 'er', entities: [{ id: 'A', attributes }], relations: [] })).toEqual([
      syntax,
    ])
    const classes = [{ id: 'A', namespace: 'x%%y' }]
    expect(problems({ kind: 'class', classes, relations: [] })).toContainEqual(syntax)
  })
})

describe('Mermaid written by hand', () => {
  it('reads `#37;` as `%`, but not in a front-matter title, where Mermaid shows the code', () => {
    const text = '---\ntitle: a#37;b\n---\nsequenceDiagram\n  A->>B: 50#37; #35;1 #59; #9829;'
    expect(read(text)).toMatchObject({
      title: 'a#37;b',
      steps: [{ text: '50% #35;1 #59; #9829;' }],
    })
    expect(read('sequenceDiagram\n  title: 50#37;\n  A->>B: hi')).toMatchObject({ title: '50%' })
  })

  it('reads a member that starts with `#37;` as public by default, not as protected', () => {
    expect(read('classDiagram\n  class A {\n    #37;x\n    #y\n  }')).toMatchObject({
      classes: [{ attributes: [{ text: '%x' }, { text: 'y', visibility: 'protected' }] }],
    })
  })

  it('still drops comments, but not `%%` inside quotes, as Mermaid does', () => {
    const text = [
      'flowchart TB',
      '%% a "whole" line',
      '  a["x %% y"] --> b %% after "it"',
      '  b --> c %% "unclosed',
    ].join('\n')
    expect(read(text)).toMatchObject({
      elements: [{ id: 'a', label: 'x %% y' }, { id: 'b' }, { id: 'c' }],
      relations: [{ to: 'b' }, { to: 'c' }],
    })
  })

  it('shows a problem with the line as it was typed', () => {
    expect(parseMermaid('erDiagram\n  ?? 5#37;').problems).toMatchObject([{ text: '?? 5#37;' }])
  })
})

describe('escapeMermaidText', () => {
  it('encodes runs of `%` and the codes it writes, nothing else', () => {
    expect(escapeMermaidText('1% %% %%%')).toBe('1% #37;#37; #37;#37;#37;')
    expect(escapeMermaidText('#37;')).toBe('#35;37#59;')
    expect(escapeMermaidText('#35;37#59;')).toBe('#35;35;37#59;')
    for (const text of PLAIN) expect(escapeMermaidText(text)).toBe(text)
  })

  it('turns every mix of the pieces it reads and writes back into itself', () => {
    const pieces = ['%', '#', '35;', '37', ';', '59;', '37;']
    let texts = ['']
    for (let length = 0; length < 6; length++) {
      texts = texts.flatMap((text) => pieces.map((piece) => text + piece))
      expect(texts.filter((t) => unescapeMermaidText(escapeMermaidText(t)) !== t)).toEqual([])
    }
  })

  it.each([
    ['percents', '%'.repeat(400_000)],
    ['percents before a line separator', `${'%'.repeat(400_000)}\u2028`],
    ['codes', '#35;'.repeat(100_000)],
    ['nested codes', `#35;${'35;'.repeat(130_000)}`],
    ['quotes', '"%'.repeat(200_000)],
  ])('writes and reads a long run of %s in linear time', (_name, text) => {
    const started = performance.now()
    expect(unescapeMermaidText(escapeMermaidText(text))).toBe(text)
    parseMermaid(`erDiagram\n${text}`)
    // Quadratic, these take minutes.
    expect(performance.now() - started).toBeLessThan(2_000)
  })
})
