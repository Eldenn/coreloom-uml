import { z } from 'zod'
import { ROLE_SLUG, ROLE_SLUG_MAX_LENGTH } from '../roles/role.ts'
import { TEAM_LIMITS } from '../teams/team.ts'
import { TOOL_SLUG, TOOL_SLUG_MAX_LENGTH, TOOLS_MAX } from '../tools.ts'

/**
 * A workflow: the steps coding agents follow for one kind of work, drawn as a graph. Its schema
 * checks the shape only, so that a half-drawn one can be saved; `workflowProblems` says what keeps
 * it from being rendered.
 */
export const WORKFLOW_LIMITS = {
  perConfig: 10,
  nodes: 30,
  edges: 60,
  notes: 20,
  groups: 10,
  /** A step's instruction, a note. */
  instruction: 2_000,
  /** A trigger, a question, an outcome, a command, a path. */
  line: 300,
  name: 100,
  description: 600,
  /** `workflow-<slug>` is a skill's name, 64 characters at most. */
  slug: 55,
  id: 64,
  rounds: 10,
  defaultRounds: 3,
  coordinate: 100_000,
} as const

export const WorkflowNodeKind = { Start: 'start', Step: 'step', Gate: 'gate', End: 'end' } as const
export type WorkflowNodeKind = (typeof WorkflowNodeKind)[keyof typeof WorkflowNodeKind]

export const WorkflowOutput = { Next: 'next', Pass: 'pass', Fail: 'fail' } as const
export type WorkflowOutput = (typeof WorkflowOutput)[keyof typeof WorkflowOutput]

export const GateCheckKind = { Command: 'command', File: 'file', Approval: 'approval' } as const
export type GateCheckKind = (typeof GateCheckKind)[keyof typeof GateCheckKind]

export type GateCheck =
  | { kind: 'command'; command: string }
  | { kind: 'file'; path: string }
  | { kind: 'approval'; question: string }

type Position = { x: number; y: number }
type NodeBase = { id: string; name: string; position: Position }

export type WorkflowNode =
  | (NodeBase & { kind: 'start'; trigger: string; tool: string | null })
  | (NodeBase & {
      kind: 'step'
      instruction: string
      /** Who does it: an agent, a team, or nobody in particular. Never both. */
      role: string | null
      team: string | null
      tools: string[]
    })
  | (NodeBase & { kind: 'gate'; check: GateCheck; maxRounds: number })
  | (NodeBase & { kind: 'end'; outcome: string })

export type WorkflowEdge = { id: string; source: string; output: WorkflowOutput; target: string }

/** A note, or a frame around nodes: for the people reading the graph, never rendered. */
export type WorkflowBox = {
  id: string
  position: Position
  width: number
  height: number
  text: string
  color: string | null
}

export type WorkflowGraph = {
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  notes: WorkflowBox[]
  groups: WorkflowBox[]
}

export type Workflow = { slug: string; name: string; description: string; graph: WorkflowGraph }

const OUTPUTS: Record<WorkflowNodeKind, readonly WorkflowOutput[]> = {
  start: [WorkflowOutput.Next],
  step: [WorkflowOutput.Next],
  gate: [WorkflowOutput.Pass, WorkflowOutput.Fail],
  end: [],
}

/** The ways out of a node, in the order they are followed and written. */
export function outputsOf(kind: WorkflowNodeKind): readonly WorkflowOutput[] {
  return OUTPUTS[kind]
}

const id = z.string().min(1).max(WORKFLOW_LIMITS.id)
const coordinate = z.number().min(-WORKFLOW_LIMITS.coordinate).max(WORKFLOW_LIMITS.coordinate)
const position = z.object({ x: coordinate, y: coordinate }).strict()
const size = z.number().min(0).max(WORKFLOW_LIMITS.coordinate)

const singleLine = (max: number) =>
  z
    .string()
    .max(max)
    .refine((text) => !/[\r\n]/.test(text), { message: 'One line only' })
const line = singleLine(WORKFLOW_LIMITS.line)
const filled = (max: number) =>
  singleLine(max).refine((text) => text.trim() !== '', { message: 'A line cannot be blank' })

const tool = z.string().max(TOOL_SLUG_MAX_LENGTH).regex(TOOL_SLUG)
const base = { id, name: singleLine(WORKFLOW_LIMITS.name), position }

const check = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('command'), command: line }).strict(),
  z.object({ kind: z.literal('file'), path: line }).strict(),
  z.object({ kind: z.literal('approval'), question: line }).strict(),
])

const node = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('start'), trigger: line, tool: tool.nullable() }).strict(),
  z
    .object({
      ...base,
      kind: z.literal('step'),
      instruction: z.string().max(WORKFLOW_LIMITS.instruction),
      role: z.string().max(ROLE_SLUG_MAX_LENGTH).regex(ROLE_SLUG).nullable(),
      // Absent from what was stored before teams.
      team: z.string().max(TEAM_LIMITS.slug).regex(ROLE_SLUG).nullable().default(null),
      tools: z
        .array(tool)
        .max(TOOLS_MAX)
        .refine((tools) => new Set(tools).size === tools.length, {
          message: 'A tool is listed twice',
        }),
    })
    .strict()
    .refine((step) => step.role === null || step.team === null, {
      message: 'A step names an agent or a team, not both',
    }),
  z
    .object({
      ...base,
      kind: z.literal('gate'),
      check,
      maxRounds: z.int().min(1).max(WORKFLOW_LIMITS.rounds),
    })
    .strict(),
  z.object({ ...base, kind: z.literal('end'), outcome: line }).strict(),
])

const edge = z.object({ id, source: id, output: z.enum(WorkflowOutput), target: id }).strict()

const box = (text: z.ZodString) =>
  z
    .object({ id, position, width: size, height: size, text, color: z.string().max(20).nullable() })
    .strict()

const graph = z
  .object({
    nodes: z.array(node).max(WORKFLOW_LIMITS.nodes),
    edges: z.array(edge).max(WORKFLOW_LIMITS.edges),
    notes: z.array(box(z.string().max(WORKFLOW_LIMITS.instruction))).max(WORKFLOW_LIMITS.notes),
    groups: z.array(box(z.string().max(WORKFLOW_LIMITS.name))).max(WORKFLOW_LIMITS.groups),
  })
  .strict()
  .superRefine((value, ctx) => {
    const kinds = new Map(value.nodes.map((item) => [item.id, item.kind]))
    const lists = {
      nodes: value.nodes,
      edges: value.edges,
      boxes: [...value.notes, ...value.groups],
    }
    for (const [name, items] of Object.entries(lists)) {
      if (new Set(items.map((item) => item.id)).size !== items.length) {
        ctx.addIssue({ code: 'custom', path: [name], message: 'An id is used twice' })
      }
    }
    value.edges.forEach((item, index) => {
      const path = ['edges', index]
      const source = kinds.get(item.source)
      if (source === undefined || !kinds.has(item.target)) {
        ctx.addIssue({ code: 'custom', path, message: 'A connection names a missing node' })
      } else if (!outputsOf(source).includes(item.output)) {
        ctx.addIssue({ code: 'custom', path, message: `A ${source} has no ${item.output} output` })
      }
    })
  })

export const workflowGraphSchema: z.ZodType<WorkflowGraph> = graph

export const workflowSchema: z.ZodType<Workflow> = z
  .object({
    slug: z.string().max(WORKFLOW_LIMITS.slug).regex(ROLE_SLUG),
    name: filled(WORKFLOW_LIMITS.name),
    description: filled(WORKFLOW_LIMITS.description),
    graph,
  })
  .strict()

/** A graph read from the database: one stored before teams has no `team` on its steps. */
export function normalizeGraph(value: WorkflowGraph): WorkflowGraph {
  return {
    ...value,
    nodes: value.nodes.map((item) =>
      item.kind === 'step' ? { ...item, team: item.team ?? null } : item,
    ),
  }
}

/** Where a node leads, in the order of its outputs. */
export function nextNodes(value: WorkflowGraph, from: WorkflowNode): WorkflowNode[] {
  return outputsOf(from.kind).flatMap((output) =>
    value.edges
      .filter((item) => item.source === from.id && item.output === output)
      .flatMap((item) => value.nodes.find((other) => other.id === item.target) ?? []),
  )
}

/** The nodes reached from `from`, itself included, breadth first; `through` may stop the walk. */
export function reachedFrom(
  value: WorkflowGraph,
  from: readonly WorkflowNode[],
  through: (node: WorkflowNode) => boolean = () => true,
): WorkflowNode[] {
  const seen = new Set(from)
  // A Set keeps its insertion order and is walked over what is added meanwhile.
  for (const item of seen) {
    for (const next of nextNodes(value, item)) if (through(next)) seen.add(next)
  }
  return [...seen]
}

/** The order steps are numbered in: breadth first from the start, `pass` before `fail`. */
export function workflowOrder(value: WorkflowGraph): WorkflowNode[] {
  return reachedFrom(
    value,
    value.nodes.filter((item) => item.kind === WorkflowNodeKind.Start),
  )
}

/** JSON with sorted keys: a database may hand an object back with its keys in another order. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_, item: unknown) =>
    typeof item === 'object' && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  )

/** Whether both write the same files: positions, notes and groups aside. */
export function sameWorkflowContent(a: Workflow, b: Workflow): boolean {
  const content = ({ graph: { nodes, edges }, ...rest }: Workflow) =>
    stable({
      ...rest,
      nodes: nodes.map((item) => stable({ ...item, position: null })).sort(),
      edges: edges.map(({ source, output, target }) => stable({ source, output, target })).sort(),
    })
  return content(a) === content(b)
}
