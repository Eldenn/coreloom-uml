import { describe, expect, it } from 'vitest'
import { missingReferences, workflowProblems } from './problems.ts'
import type { GateCheck, WorkflowGraph, WorkflowNode, WorkflowOutput } from './workflow.ts'

const at = { x: 0, y: 0 }
const NODES: Record<string, (id: string) => WorkflowNode> = {
  start: (id) => ({ id, kind: 'start', name: id, position: at, trigger: 'A ticket', tool: null }),
  step: (id) => ({
    id,
    kind: 'step',
    name: id,
    position: at,
    instruction: 'Do it.',
    role: null,
    team: null,
    tools: [],
  }),
  gate: (id) => gate(id, { kind: 'approval', question: 'Right?' }),
  end: (id) => ({ id, kind: 'end', name: id, position: at, outcome: 'Done' }),
}
const gate = (id: string, check: GateCheck): WorkflowNode => ({
  id,
  kind: 'gate',
  name: id,
  position: at,
  check,
  maxRounds: 3,
})

/** `step-a` is a step; `gate-b:pass>end` a connection from its `pass` output. */
function draw(ids: string, links: string): WorkflowGraph {
  return {
    nodes: ids
      .split(' ')
      .map((id) => (NODES[id.split('-')[0] ?? ''] ?? NODES.step)?.(id) as WorkflowNode),
    edges: links
      .split(' ')
      .filter(Boolean)
      .map((link, index) => {
        const [from = '', target = ''] = link.split('>')
        const [source = '', output = 'next'] = from.split(':')
        return { id: String(index), source, output: output as WorkflowOutput, target }
      }),
    notes: [],
    groups: [],
  }
}
const problems = (graph: WorkflowGraph) =>
  workflowProblems({ graph }).map(({ code, nodeId }) => [code, nodeId])

describe('workflowProblems', () => {
  it('finds nothing in a finished workflow, whose loop goes through a gate', () => {
    const graph = draw(
      'start step-a gate-b end',
      'start>step-a step-a>gate-b gate-b:pass>end gate-b:fail>step-a',
    )
    expect(problems(graph)).toEqual([])
  })

  it('a start and an end alone are nothing to follow', () => {
    expect(problems(draw('start end', 'start>end'))).toEqual([['no_step', null]])
  })

  it.each([
    ['step-a end', 'step-a>end', [['start_count', null]]],
    ['start start-2 step-a end', 'start>step-a start-2>step-a step-a>end', [['start_count', null]]],
    [
      'start step-a',
      'start>step-a step-a>step-a',
      [
        ['no_end', null],
        ['loop_without_gate', 'step-a'],
      ],
    ],
    ['start step-a end', 'start>end step-a>end', [['unreachable', 'step-a']]],
    [
      'start gate-a step-b end',
      'start>gate-a gate-a:pass>end gate-a:fail>step-b',
      [
        ['no_way_out', 'step-b'],
        ['output_unconnected', 'step-b'],
      ],
    ],
    [
      'start step-a end end-2',
      'start>step-a step-a>end step-a>end-2',
      [['output_twice', 'step-a']],
    ],
    [
      'start step-a gate-b end',
      'start>step-a step-a>gate-b gate-b:pass>end gate-b:fail>start',
      [['input_of_start', 'start']],
    ],
  ])('%s, %s', (nodes, links, expected) => {
    expect(problems(draw(nodes, links))).toEqual(expected)
  })

  it('a loop of two steps is reported and ends', () => {
    const graph = draw('start step-a step-b end', 'start>step-a step-a>step-b step-b>step-a')
    expect(problems(graph).filter(([code]) => code === 'loop_without_gate')).toEqual([
      ['loop_without_gate', 'step-a'],
      ['loop_without_gate', 'step-b'],
    ])
  })

  it('two gates that fail into each other are reported', () => {
    const graph = draw(
      'start step-c gate-a gate-b end',
      'start>step-c step-c>gate-a gate-a:pass>end gate-a:fail>gate-b gate-b:pass>end gate-b:fail>gate-a',
    )
    expect(problems(graph)).toEqual([
      ['loop_without_step', 'gate-a'],
      ['loop_without_step', 'gate-b'],
    ])
  })

  it('reports each empty text', () => {
    const graph = draw('start step-a end', 'start>step-a step-a>end')
    const nodes = graph.nodes.map((node): WorkflowNode => {
      if (node.kind === 'start') return { ...node, trigger: ' ' }
      if (node.kind === 'step') return { ...node, instruction: '' }
      return node.kind === 'end' ? { ...node, outcome: '' } : node
    })
    expect(problems({ ...graph, nodes })).toEqual([
      ['empty_text', 'start'],
      ['empty_text', 'step-a'],
      ['empty_text', 'end'],
    ])
  })

  const checked = (check: GateCheck) => {
    const graph = draw(
      'start step-a gate-b end',
      'start>step-a step-a>gate-b gate-b:pass>end gate-b:fail>step-a',
    )
    const nodes = graph.nodes.map((node) => (node.id === 'gate-b' ? gate('gate-b', check) : node))
    return problems({ ...graph, nodes }).map(([code]) => code)
  }

  it('takes one plain command', () => {
    expect(checked({ kind: 'command', command: 'pnpm test' })).toEqual([])
    for (const command of ['', 'pnpm test && rm -rf /', 'pnpm test | cat', 'echo "hi"']) {
      expect(checked({ kind: 'command', command }), command).toEqual(['invalid_command'])
    }
  })

  it('takes a path of the repository', () => {
    expect(checked({ kind: 'file', path: 'docs/plans/*.md' })).toEqual([])
    for (const path of ['', 'docs/*/a.md', '/etc/x', '../x', 'a\\b', 'C:/x']) {
      expect(checked({ kind: 'file', path }), path).toEqual(['invalid_path'])
    }
  })
})

describe('missingReferences', () => {
  it('names the node of each role or tool that is gone', () => {
    const graph = draw('start step-a', '')
    const nodes = graph.nodes.map((node): WorkflowNode => {
      if (node.kind === 'start') return { ...node, tool: 'linear' }
      return node.kind === 'step' ? { ...node, role: 'reviewer', tools: ['linear', 'figma'] } : node
    })
    expect(
      missingReferences(
        { graph: { ...graph, nodes } },
        { roles: [], teams: [], tools: ['linear'] },
      ),
    ).toEqual([
      { nodeId: 'step-a', kind: 'role', slug: 'reviewer' },
      { nodeId: 'step-a', kind: 'tool', slug: 'figma' },
    ])
  })

  it('names the node of a team that is gone', () => {
    const graph = draw('step-a step-b', '')
    const nodes = graph.nodes.map((node) =>
      node.kind === 'step' ? { ...node, team: node.id === 'step-a' ? 'dev' : 'ops' } : node,
    )
    expect(
      missingReferences({ graph: { ...graph, nodes } }, { roles: [], teams: ['dev'], tools: [] }),
    ).toEqual([{ nodeId: 'step-b', kind: 'team', slug: 'ops' }])
  })
})
