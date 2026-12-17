// An agent workflow between the API's shape and the node editor's. Pure: what the editor adds for
// graphs that run (pinned samples, disabled nodes) is dropped, and what it leaves out is filled in.
import type {
  Workflow as EditorGraph,
  WorkflowNode as EditorNode,
} from '@/components/ui/node-editor'
import type { AgentConfig } from '@/lib/agent-configs'
import { slugify } from '@/lib/agent-role-fields'

export type WorkflowGraph = AgentConfig['workflows'][number]['graph']
export type WorkflowNode = WorkflowGraph['nodes'][number]
export type WorkflowOutput = WorkflowGraph['edges'][number]['output']
type EditorNote = NonNullable<EditorGraph['notes']>[number]
type EditorGroup = NonNullable<EditorGraph['groups']>[number]
export type GateCheck = Extract<WorkflowNode, { kind: 'gate' }>['check']

/** Limits the API checks, repeated so the editor says them before the server does. */
export const WORKFLOWS_MAX = 10
export const TEMPLATES_MAX = 50
export const WORKFLOW_NAME_MAX_LENGTH = 100
export const WORKFLOW_DESCRIPTION_MAX_LENGTH = 600
export const ROUNDS_MAX = 10
export const ROUNDS_DEFAULT = 3
const INSTRUCTION_MAX_LENGTH = 2_000
const LINE_MAX_LENGTH = 300

/** "None" in a select, which takes no empty value; no slug can be it. */
export const NO_CHOICE = ':none'

const ROLE = 'role:'
const TEAM = 'team:'
export const roleChoice = (slug: string) => `${ROLE}${slug}`
export const teamChoice = (slug: string) => `${TEAM}${slug}`

/** The choice of a step: a team comes first, a step names one or the other. */
export function whoChoice({ role, team }: { role: string | null; team: string | null }): string {
  if (team) return teamChoice(team)
  return role ? roleChoice(role) : NO_CHOICE
}

/** Who does a step: the editor holds an agent or a team as one choice. */
export function parseWho(value: unknown): { role: string | null; team: string | null } {
  const who = text(value)
  return {
    role: who.startsWith(ROLE) ? who.slice(ROLE.length) : null,
    team: who.startsWith(TEAM) ? who.slice(TEAM.length) : null,
  }
}

const FIRST_OUTPUT: Partial<Record<string, WorkflowOutput>> = { gate: 'pass' }

const text = (value: unknown) => (typeof value === 'string' ? value : '')
const choice = (value: unknown) => (value === NO_CHOICE ? null : text(value) || null)

/** The check of a gate's `data`; a gate just added runs a command, still to type. */
export function gateCheck(value: unknown): GateCheck {
  const check = (value ?? {}) as Partial<Record<string, unknown>>
  switch (check.kind) {
    case 'file':
      return { kind: 'file', path: text(check.path) }
    case 'approval':
      return { kind: 'approval', question: text(check.question) }
    default:
      return { kind: 'command', command: text(check.command) }
  }
}

/** The one text of a check: its command, its path or its question. */
export function gateText(check: GateCheck): string {
  switch (check.kind) {
    case 'command':
      return check.command
    case 'file':
      return check.path
    case 'approval':
      return check.question
  }
}

function rounds(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ROUNDS_DEFAULT
  return Math.min(ROUNDS_MAX, Math.max(1, Math.round(value)))
}

function nodeData(node: WorkflowNode): Record<string, unknown> {
  switch (node.kind) {
    case 'start':
      return { trigger: node.trigger, tool: node.tool ?? NO_CHOICE }
    case 'step':
      return {
        instruction: node.instruction,
        who: whoChoice(node),
        tools: node.tools,
      }
    case 'gate':
      return { check: node.check, maxRounds: node.maxRounds }
    case 'end':
      return { outcome: node.outcome }
  }
}

/** The canvas's colours are the editor's own: one it doesn't know falls back to its default. */
const box = ({ id, position, width, height, color }: WorkflowGraph['notes'][number]) => ({
  id,
  position,
  width,
  height,
  ...(color === null ? {} : { color: color as NonNullable<EditorNote['color']> }),
})

export function toEditorGraph(graph: WorkflowGraph): EditorGraph {
  return {
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      type: node.kind,
      position: node.position,
      ...(node.name ? { name: node.name } : {}),
      data: nodeData(node),
    })),
    edges: graph.edges.map(({ id, source, output, target }) => ({
      id,
      source,
      sourcePort: output,
      target,
    })),
    notes: graph.notes.map((note) => ({ ...box(note), text: note.text })),
    groups: graph.groups.map((group) => ({ ...box(group), label: group.text })),
  }
}

const rounded = ({ x, y }: { x: number; y: number }) => ({ x: Math.round(x), y: Math.round(y) })

function fromNode({ id, type, name = '', position, data = {} }: EditorNode): WorkflowNode {
  const base = { id, name, position: rounded(position) }
  switch (type) {
    case 'start':
      return { ...base, kind: 'start', trigger: text(data.trigger), tool: choice(data.tool) }
    case 'gate':
      return {
        ...base,
        kind: 'gate',
        check: gateCheck(data.check),
        maxRounds: rounds(data.maxRounds),
      }
    case 'end':
      return { ...base, kind: 'end', outcome: text(data.outcome) }
    default:
      return {
        ...base,
        kind: 'step',
        instruction: text(data.instruction),
        ...parseWho(data.who),
        tools: Array.isArray(data.tools) ? (data.tools as string[]) : [],
      }
  }
}

const fromBox = (item: EditorNote | EditorGroup) => ({
  id: item.id,
  position: rounded(item.position),
  width: Math.round(item.width),
  height: Math.round(item.height),
  text: 'label' in item ? item.label : item.text,
  color: item.color ?? null,
})

export function fromEditorGraph(graph: EditorGraph): WorkflowGraph {
  const kinds = new Map(graph.nodes.map((node) => [node.id, node.type]))
  return {
    nodes: graph.nodes.map(fromNode),
    edges: graph.edges.map(({ id, source, sourcePort, target }) => ({
      id,
      source,
      output:
        (sourcePort as WorkflowOutput | undefined) ??
        FIRST_OUTPUT[kinds.get(source) ?? ''] ??
        'next',
      target,
    })),
    notes: (graph.notes ?? []).map(fromBox),
    groups: (graph.groups ?? []).map(fromBox),
  }
}

/** JSON with sorted keys: the database hands an object back with its keys in another order. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_, item: unknown) =>
    typeof item === 'object' && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  )

/** Whether there is nothing to save, positions included. */
export const sameGraph = (a: WorkflowGraph, b: WorkflowGraph) => stable(a) === stable(b)

/** The nodes with a text the API would refuse, with the length it takes. */
export function tooLong(graph: WorkflowGraph): { nodeId: string; max: number }[] {
  return graph.nodes.flatMap((node) => {
    const texts: [string, number][] = [[node.name, WORKFLOW_NAME_MAX_LENGTH]]
    if (node.kind === 'start') texts.push([node.trigger, LINE_MAX_LENGTH])
    if (node.kind === 'step') texts.push([node.instruction, INSTRUCTION_MAX_LENGTH])
    if (node.kind === 'end') texts.push([node.outcome, LINE_MAX_LENGTH])
    if (node.kind === 'gate') texts.push([gateText(node.check), LINE_MAX_LENGTH])
    return texts
      .filter(([value, max]) => value.length > max)
      .map(([, max]) => ({ nodeId: node.id, max }))
  })
}

/** What a workflow drawn from nothing opens with. */
export const EMPTY_GRAPH: WorkflowGraph = {
  nodes: [
    {
      id: 'start',
      kind: 'start',
      name: '',
      position: { x: 0, y: 0 },
      trigger: '',
      tool: null,
    },
    { id: 'end', kind: 'end', name: '', position: { x: 720, y: 0 }, outcome: '' },
  ],
  edges: [{ id: 'start-next-end', source: 'start', output: 'next', target: 'end' }],
  notes: [],
  groups: [],
}

/** A slug no other workflow of the configuration has, within the API's 55 characters. */
export function workflowSlug(name: string, taken: readonly string[]): string {
  // Room for "-2" to "-10": a configuration holds ten workflows at most.
  const base = slugify(name).slice(0, 52).replace(/-+$/, '')
  if (!taken.includes(base)) return base
  let copy = 2
  while (taken.includes(`${base}-${copy}`)) copy += 1
  return `${base}-${copy}`
}
