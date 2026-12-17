import { describe, expect, it } from 'vitest'

import type { Workflow } from '@/components/ui/node-editor'

import {
  EMPTY_GRAPH,
  fromEditorGraph,
  NO_CHOICE,
  sameGraph,
  toEditorGraph,
  tooLong,
  type WorkflowGraph,
  workflowSlug,
} from './workflow-graph'

const graph: WorkflowGraph = {
  nodes: [
    {
      id: 'start',
      kind: 'start',
      name: '',
      position: { x: 0, y: 0 },
      trigger: 'A ticket is assigned',
      tool: 'tickets',
    },
    {
      id: 'build',
      kind: 'step',
      name: 'Build',
      position: { x: 360, y: 0 },
      instruction: 'Write the code.',
      role: null,
      team: 'development',
      tools: ['tickets'],
    },
    {
      id: 'tests',
      kind: 'gate',
      name: 'Tests',
      position: { x: 720, y: 0 },
      check: { kind: 'command', command: 'pnpm test' },
      maxRounds: 5,
    },
    {
      id: 'end',
      kind: 'end',
      name: 'Done',
      position: { x: 1080, y: 0 },
      outcome: 'A pull request is open',
    },
  ],
  edges: [
    { id: 'a', source: 'start', output: 'next', target: 'build' },
    { id: 'b', source: 'build', output: 'next', target: 'tests' },
    { id: 'c', source: 'tests', output: 'pass', target: 'end' },
    { id: 'd', source: 'tests', output: 'fail', target: 'build' },
  ],
  notes: [
    {
      id: 'n',
      position: { x: 0, y: 200 },
      width: 240,
      height: 140,
      text: 'Read me',
      color: 'blue',
    },
  ],
  groups: [
    { id: 'g', position: { x: 300, y: -60 }, width: 700, height: 260, text: 'Loop', color: null },
  ],
}

const one = (node: Workflow['nodes'][number], edges: Workflow['edges'] = []): Workflow => ({
  nodes: [node],
  edges,
})

describe('the graph of a workflow in the node editor', () => {
  it('comes back as it was sent', () => {
    expect(fromEditorGraph(toEditorGraph(graph))).toEqual(graph)
  })

  it('holds who does a step as one choice: an agent, a team or nobody', () => {
    const step = graph.nodes[1] as Extract<WorkflowGraph['nodes'][number], { kind: 'step' }>
    const steps = [
      { ...step, id: 'a', role: 'development', team: null },
      { ...step, id: 'b', role: null, team: 'development' },
      { ...step, id: 'c', role: null, team: null },
    ]
    const edited = toEditorGraph({ ...graph, nodes: steps })
    expect(edited.nodes.map((node) => node.data?.who)).toEqual([
      'role:development',
      'team:development',
      NO_CHOICE,
    ])
    expect(sameGraph(fromEditorGraph(edited), { ...graph, nodes: steps })).toBe(true)
  })

  it('drops what the editor keeps for a run', () => {
    const edited = toEditorGraph(graph)
    const nodes = edited.nodes.map((node) => ({ ...node, disabled: true, pinned: { a: 1 } }))
    expect(fromEditorGraph({ ...edited, nodes })).toEqual(graph)
  })

  it('gives a gate just added its check and its rounds', () => {
    const { nodes } = fromEditorGraph(
      one({ id: 'gate', type: 'gate', position: { x: 1.4, y: 2.6 }, data: {} }),
    )
    expect(nodes).toEqual([
      {
        id: 'gate',
        kind: 'gate',
        name: '',
        position: { x: 1, y: 3 },
        check: { kind: 'command', command: '' },
        maxRounds: 3,
      },
    ])
  })

  it.each([
    ['', 3],
    [0, 1],
    [99, 10],
    [2.4, 2],
  ])('reads %j rounds as %i', (maxRounds, expected) => {
    const { nodes } = fromEditorGraph(
      one({ id: 'gate', type: 'gate', position: { x: 0, y: 0 }, data: { maxRounds } }),
    )
    expect(nodes[0]).toMatchObject({ maxRounds: expected })
  })

  it('reads no choice as none', () => {
    const { nodes } = fromEditorGraph(
      one({ id: 's', type: 'step', position: { x: 0, y: 0 }, data: { who: NO_CHOICE } }),
    )
    expect(nodes[0]).toMatchObject({ role: null, team: null, tools: [], instruction: '' })
  })

  it('gives a connection without an output its source’s first one', () => {
    const edited = toEditorGraph(graph)
    const edges = edited.edges.map(({ id, source, target }) => ({ id, source, target }))
    expect(fromEditorGraph({ ...edited, edges }).edges.map((edge) => edge.output)).toEqual([
      'next',
      'next',
      'pass',
      'pass',
    ])
  })

  it('is the same whatever the order of its keys, and another once a node moved', () => {
    const reordered: WorkflowGraph = {
      groups: graph.groups,
      notes: graph.notes,
      edges: graph.edges.map(({ id, ...edge }) => ({ ...edge, id })),
      nodes: graph.nodes,
    }
    expect(sameGraph(graph, reordered)).toBe(true)
    const moved = structuredClone(graph)
    moved.nodes[0].position.x = 10
    expect(sameGraph(graph, moved)).toBe(false)
  })

  it('names the nodes whose text is over the limit', () => {
    expect(tooLong(graph)).toEqual([])
    const long = structuredClone(graph)
    Object.assign(long.nodes[0], { trigger: 'a'.repeat(301) })
    Object.assign(long.nodes[1], { instruction: 'a'.repeat(2001) })
    Object.assign(long.nodes[2], { check: { kind: 'command', command: 'a'.repeat(301) } })
    expect(tooLong(long)).toEqual([
      { nodeId: 'start', max: 300 },
      { nodeId: 'build', max: 2000 },
      { nodeId: 'tests', max: 300 },
    ])
  })
})

describe('a workflow drawn from nothing', () => {
  it('goes from its start to its end', () => {
    expect(EMPTY_GRAPH.nodes.map((node) => node.kind)).toEqual(['start', 'end'])
    expect(EMPTY_GRAPH.edges).toMatchObject([{ source: 'start', output: 'next', target: 'end' }])
  })

  it('takes a free slug from its name, 55 characters at most', () => {
    expect(workflowSlug('Bug fix', [])).toBe('bug-fix')
    expect(workflowSlug('Bug fix', ['bug-fix', 'bug-fix-2'])).toBe('bug-fix-3')
    expect(workflowSlug('***', [])).toBe('')
    const long = workflowSlug('a'.repeat(80), [])
    expect(long).toHaveLength(52)
    expect(workflowSlug('a'.repeat(80), [long])).toBe(`${long}-2`)
  })
})
