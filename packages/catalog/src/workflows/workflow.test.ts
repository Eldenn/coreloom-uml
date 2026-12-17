import { describe, expect, it } from 'vitest'
import {
  normalizeGraph,
  sameWorkflowContent,
  type Workflow,
  type WorkflowNode,
  workflowOrder,
  workflowSchema,
} from './workflow.ts'

const at = { x: 0, y: 0 }
const step = (id: string, instruction = 'Do it.'): WorkflowNode => ({
  id,
  kind: 'step',
  name: id,
  position: at,
  instruction,
  role: null,
  team: null,
  tools: [],
})
const gate = (id: string): WorkflowNode => ({
  id,
  kind: 'gate',
  name: id,
  position: at,
  check: { kind: 'approval', question: 'Right?' },
  maxRounds: 3,
})

const workflow: Workflow = {
  slug: 'feature',
  name: 'Feature',
  description: 'Use for a feature.',
  graph: {
    nodes: [
      { id: 'start', kind: 'start', name: 'Start', position: at, trigger: 'A ticket', tool: null },
      step('plan'),
      gate('approve'),
      step('code'),
      gate('test'),
      { id: 'end', kind: 'end', name: 'End', position: at, outcome: 'A pull request' },
    ],
    edges: [
      { id: '1', source: 'start', output: 'next', target: 'plan' },
      { id: '2', source: 'plan', output: 'next', target: 'approve' },
      { id: '3', source: 'approve', output: 'fail', target: 'plan' },
      { id: '4', source: 'approve', output: 'pass', target: 'code' },
      { id: '5', source: 'code', output: 'next', target: 'test' },
      { id: '6', source: 'test', output: 'fail', target: 'code' },
      { id: '7', source: 'test', output: 'pass', target: 'end' },
    ],
    notes: [],
    groups: [],
  },
}

const accepts = (graph: Partial<Record<keyof Workflow['graph'], unknown>>) =>
  workflowSchema.safeParse({ ...workflow, graph: { ...workflow.graph, ...graph } }).success

describe('workflowSchema', () => {
  it('takes a workflow, and a draft with an empty instruction', () => {
    expect(workflowSchema.parse(workflow)).toEqual(workflow)
    expect(accepts({ nodes: [step('plan', '')], edges: [] })).toBe(true)
  })

  it('refuses what is not a graph within the limits', () => {
    const { nodes, edges } = workflow.graph
    expect(accepts({ nodes: Array.from({ length: 31 }, (_, i) => step(`s${i}`)), edges: [] })).toBe(
      false,
    )
    expect(accepts({ nodes: [...nodes, step('plan')] })).toBe(false)
    expect(
      accepts({ edges: [...edges, { id: '8', source: 'plan', output: 'next', target: 'gone' }] }),
    ).toBe(false)
    expect(
      accepts({ edges: [...edges, { id: '8', source: 'plan', output: 'pass', target: 'end' }] }),
    ).toBe(false)
    expect(accepts({ nodes: [{ ...step('plan'), extra: 1 }], edges: [] })).toBe(false)
    expect(accepts({ nodes: [step('plan', 'x'.repeat(2001))], edges: [] })).toBe(false)
  })
})

describe('a step and its team', () => {
  const withStep = (change: object) => ({
    ...workflow,
    graph: {
      ...workflow.graph,
      nodes: workflow.graph.nodes.map((node) =>
        node.kind === 'step' ? { ...node, ...change } : node,
      ),
    },
  })

  it('reads one stored before teams as given to none', () => {
    const old = JSON.parse(JSON.stringify(withStep({ team: undefined }))) as Workflow
    expect(workflowSchema.parse(old)).toEqual(workflow)
    expect(normalizeGraph(old.graph)).toEqual(workflow.graph)
  })

  it('names an agent or a team, not both', () => {
    expect(workflowSchema.safeParse(withStep({ team: 'dev' })).success).toBe(true)
    expect(workflowSchema.safeParse(withStep({ team: 'dev', role: 'reviewer' })).success).toBe(
      false,
    )
  })
})

describe('workflowOrder', () => {
  it('walks from the start, the way that passes first', () => {
    expect(workflowOrder(workflow.graph).map((node) => node.id)).toEqual([
      'start',
      'plan',
      'approve',
      'code',
      'test',
      'end',
    ])
  })
})

describe('sameWorkflowContent', () => {
  const change = (graph: Partial<Workflow['graph']>): Workflow => ({
    ...workflow,
    graph: { ...workflow.graph, ...graph },
  })
  const box = { id: 'n', position: at, width: 10, height: 10, text: 'Hi', color: null }

  it('leaves out where things are, the notes and the groups', () => {
    const moved = workflow.graph.nodes.map((node) => ({ ...node, position: { x: 9, y: 9 } }))
    expect(
      sameWorkflowContent(workflow, change({ nodes: moved, notes: [box], groups: [box] })),
    ).toBe(true)
  })

  it('does not depend on the order of keys, nodes or connections', () => {
    const shuffled = JSON.parse(
      JSON.stringify(
        workflow.graph.nodes.map((node) => Object.fromEntries(Object.entries(node).reverse())),
      ),
    ) as WorkflowNode[]
    const next = change({ nodes: shuffled.reverse(), edges: [...workflow.graph.edges].reverse() })
    expect(sameWorkflowContent(workflow, next)).toBe(true)
  })

  it('sees a step given to a team', () => {
    const nodes = workflow.graph.nodes.map((node) =>
      node.kind === 'step' ? { ...node, team: 'dev' } : node,
    )
    expect(sameWorkflowContent(workflow, change({ nodes }))).toBe(false)
  })

  it('sees a changed instruction', () => {
    const nodes = workflow.graph.nodes.map((node) =>
      node.id === 'plan' ? step('plan', 'Do something else.') : node,
    )
    expect(sameWorkflowContent(workflow, change({ nodes }))).toBe(false)
  })
})
