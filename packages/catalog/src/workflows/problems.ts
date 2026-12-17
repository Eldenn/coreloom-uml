import { splitCommands } from '../targets/commands.ts'
import {
  nextNodes,
  outputsOf,
  reachedFrom,
  type Workflow,
  type WorkflowGraph,
  type WorkflowNode,
  WorkflowNodeKind,
} from './workflow.ts'

/** What keeps a workflow from being rendered. A saved draft may have any of them. */
export const WORKFLOW_PROBLEM_CODES = [
  'start_count',
  'no_end',
  'no_step',
  'unreachable',
  'no_way_out',
  'output_unconnected',
  'output_twice',
  'input_of_start',
  'loop_without_gate',
  'loop_without_step',
  'empty_text',
  'invalid_command',
  'invalid_path',
] as const
export type WorkflowProblemCode = (typeof WORKFLOW_PROBLEM_CODES)[number]

/** `nodeId` is null for a problem of the whole graph. */
export type WorkflowProblem = { code: WorkflowProblemCode; nodeId: string | null; message: string }

const MESSAGES: Record<WorkflowProblemCode, string> = {
  start_count: 'A workflow has exactly one start',
  no_end: 'A workflow has at least one end',
  no_step: 'A workflow has at least one step',
  unreachable: 'Nothing leads here from the start',
  no_way_out: 'No end can be reached from here',
  output_unconnected: 'One of its outputs leads nowhere',
  output_twice: 'One of its outputs leads to two places',
  input_of_start: 'Nothing can lead back to the start',
  loop_without_gate: 'This loop has no check to leave it by',
  loop_without_step: 'This loop holds only checks: nothing changes between two rounds',
  empty_text: 'Its text is empty',
  invalid_command: 'The command must be one plain command, without pipe, quote or `&&`',
  invalid_path: 'The path must stay in the repository, with `*` only in its last part',
}

/** Problems of the whole graph first, then node by node in the graph's order. */
export function workflowProblems({ graph }: Pick<Workflow, 'graph'>): WorkflowProblem[] {
  const starts = graph.nodes.filter((node) => node.kind === WorkflowNodeKind.Start)
  const ends = graph.nodes.filter((node) => node.kind === WorkflowNodeKind.End)
  const reached = new Set(reachedFrom(graph, starts))
  const problem = (code: WorkflowProblemCode, nodeId: string | null = null): WorkflowProblem => ({
    code,
    nodeId,
    message: MESSAGES[code],
  })

  const problems: WorkflowProblem[] = []
  if (starts.length !== 1) problems.push(problem('start_count'))
  if (ends.length === 0) problems.push(problem('no_end'))
  if (!graph.nodes.some((node) => node.kind === 'step')) problems.push(problem('no_step'))

  for (const node of graph.nodes) {
    const add = (code: WorkflowProblemCode) => problems.push(problem(code, node.id))
    if (starts.length > 0 && !reached.has(node)) add('unreachable')
    else if (ends.length > 0 && !reachedFrom(graph, [node]).some((item) => item.kind === 'end')) {
      add('no_way_out')
    }
    const targets = outputsOf(node.kind).map(
      (output) =>
        graph.edges.filter((edge) => edge.source === node.id && edge.output === output).length,
    )
    if (targets.includes(0)) add('output_unconnected')
    if (targets.some((count) => count > 1)) add('output_twice')
    if (node.kind === 'start' && graph.edges.some((edge) => edge.target === node.id)) {
      add('input_of_start')
    }
    if (loops(graph, node, (item) => item.kind !== 'gate')) add('loop_without_gate')
    if (loops(graph, node, (item) => item.kind === 'gate')) add('loop_without_step')
    const text = textProblem(node)
    if (text) add(text)
  }
  return problems
}

/** Whether a node leads back to itself through nodes that all match, itself included. */
function loops(
  graph: WorkflowGraph,
  node: WorkflowNode,
  matches: (node: WorkflowNode) => boolean,
): boolean {
  if (!matches(node)) return false
  return reachedFrom(graph, nextNodes(graph, node).filter(matches), matches).includes(node)
}

function textProblem(node: WorkflowNode): WorkflowProblemCode | null {
  const empty = (text: string) => (text.trim() === '' ? 'empty_text' : null)
  switch (node.kind) {
    case 'start':
      return empty(node.trigger)
    case 'step':
      return empty(node.instruction)
    case 'end':
      return empty(node.outcome)
    case 'gate':
      if (node.check.kind === 'approval') return empty(node.check.question)
      if (node.check.kind === 'command') {
        const command = node.check.command.trim()
        const commands = splitCommands(command)
        return commands.length === 1 && commands[0] === command ? null : 'invalid_command'
      }
      return isRepositoryGlob(node.check.path.trim()) ? null : 'invalid_path'
  }
}

/** A file's path from the repository root; its last part may hold `*`. */
function isRepositoryGlob(path: string): boolean {
  const parts = path.split('/')
  const last = parts.pop() ?? ''
  return (
    !path.includes('\\') &&
    !/^[a-z]:/i.test(path) &&
    [...parts, last].every((part) => part !== '' && part !== '.' && part !== '..') &&
    !parts.some((part) => part.includes('*'))
  )
}

/** The roles, teams and tools a workflow names that the configuration no longer has, node by node. */
export function missingReferences(
  { graph }: Pick<Workflow, 'graph'>,
  held: { roles: readonly string[]; teams: readonly string[]; tools: readonly string[] },
): { nodeId: string; kind: 'role' | 'team' | 'tool'; slug: string }[] {
  return graph.nodes.flatMap((node) => {
    const roles = node.kind === 'step' && node.role !== null ? [node.role] : []
    const teams = node.kind === 'step' && node.team !== null ? [node.team] : []
    const tools =
      node.kind === 'step' ? node.tools : node.kind === 'start' && node.tool ? [node.tool] : []
    return [
      ...roles
        .filter((slug) => !held.roles.includes(slug))
        .map((slug) => ({ nodeId: node.id, kind: 'role' as const, slug })),
      ...teams
        .filter((slug) => !held.teams.includes(slug))
        .map((slug) => ({ nodeId: node.id, kind: 'team' as const, slug })),
      ...tools
        .filter((slug) => !held.tools.includes(slug))
        .map((slug) => ({ nodeId: node.id, kind: 'tool' as const, slug })),
    ]
  })
}
