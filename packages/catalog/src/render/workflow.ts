import { type AgentTool, ToolKind } from '../tools.ts'
import {
  WORKFLOW_LIMITS,
  type Workflow,
  type WorkflowNode,
  type WorkflowOutput,
  workflowOrder,
} from '../workflows/workflow.ts'
import { blockMarkdown, inlineMarkdown, oneLine, stripMarkers, wellFormed } from './markdown.ts'

/** A role a step may name: `files` are its files for the tools that read this copy of the skill. */
export type WorkflowRole = { slug: string; name: string; files: readonly string[] }

type WorkflowContext = { roles: readonly WorkflowRole[]; tools: readonly AgentTool[] }

/** The skill's `name`, which is also its folder's. */
export const workflowSkillName = (slug: string): string => `workflow-${slug}`

const INTRO =
  "Follow the steps below in order, one at a time, and say which step you are starting. The rules of AGENTS.md hold at every step. Do not skip a step or a check: when you cannot do one, stop and ask the person. When a step's agent cannot write files, save for it the document it hands back."

const FALLBACK_NAMES = { start: 'Start', step: 'Step', gate: 'Check', end: 'End' } as const

/**
 * The whole `SKILL.md` of a workflow without a problem, without a final line break. A role or a
 * tool the configuration no longer holds is left out.
 */
export function renderWorkflow(workflow: Workflow, context: WorkflowContext): string {
  const { graph } = workflow
  const order = workflowOrder(graph)
  const numbered = order.filter((node) => node.kind === 'step' || node.kind === 'gate')
  const ends = order.filter((node) => node.kind === 'end')

  /** Where an output leads, as "step 2" or "the end". */
  const destination = (from: WorkflowNode, output: WorkflowOutput) => {
    const edge = graph.edges.find((item) => item.source === from.id && item.output === output)
    const index = numbered.findIndex((node) => node.id === edge?.target)
    if (index !== -1) {
      return {
        text: `step ${index + 1}`,
        back: index <= numbered.findIndex((node) => node.id === from.id),
      }
    }
    const end = ends.find((node) => node.id === edge?.target)
    const named = end && ends.length > 1 ? ` "${nameOf(end)}"` : ''
    return { text: `the end${named}`, back: false }
  }

  const parts = numbered.map((node, index) =>
    node.kind === 'step'
      ? [
          `## ${index + 1}. ${nameOf(node)}`,
          ...agentLine(node.role, context.roles),
          ...toolsLine(node.tools, context.tools),
          instructionMarkdown(node.instruction),
          `Next: ${destination(node, 'next').text}.`,
        ]
      : [
          `## ${index + 1}. Check: ${nameOf(node)}`,
          ...gateLines(node, destination(node, 'pass').text, destination(node, 'fail')),
        ],
  )
  const starts = order.flatMap((node) =>
    node.kind === 'start'
      ? [`Starts when: ${line(node.trigger)}${startTool(node.tool, context.tools)}`]
      : [],
  )
  const frontmatter = [
    // As a role's: a JSON string is a YAML double-quoted scalar, which nothing in it can end.
    `name: ${JSON.stringify(workflowSkillName(workflow.slug))}`,
    `description: ${JSON.stringify(wellFormed(oneLine(stripMarkers(workflow.description))))}`,
  ]
  return [
    `---\n${frontmatter.join('\n')}\n---`,
    `# ${line(workflow.name)}`,
    INTRO,
    ...starts,
    ...parts.flat(),
    ...ends.flatMap((node) => [`## End: ${nameOf(node)}`, `Hand back: ${line(node.outcome)}`]),
  ].join('\n\n')
}

const line = (text: string) => inlineMarkdown(text, WORKFLOW_LIMITS.line)

const nameOf = (node: WorkflowNode) =>
  inlineMarkdown(node.name, WORKFLOW_LIMITS.name) || FALLBACK_NAMES[node.kind]

const toolLabel = (tool: AgentTool) =>
  `**${inlineMarkdown(tool.name) || tool.slug}** (${tool.kind === ToolKind.Api ? 'HTTP API' : `MCP server \`${tool.slug}\``})`

function startTool(slug: string | null, tools: readonly AgentTool[]): string {
  const tool = tools.find((item) => item.slug === slug)
  return tool ? ` Read it with ${toolLabel(tool)}.` : ''
}

function toolsLine(slugs: readonly string[], tools: readonly AgentTool[]): string[] {
  const held = tools.filter((tool) => slugs.includes(tool.slug))
  return held.length > 0 ? [`Tools: ${held.map(toolLabel).join(', ')}.`] : []
}

function agentLine(slug: string | null, roles: readonly WorkflowRole[]): string[] {
  const role = roles.find((item) => item.slug === slug)
  if (!role) return []
  const name = `Agent: **${inlineMarkdown(role.name)}**.`
  if (role.files.length === 0) return [name]
  const files = role.files.map((file) => `\`${file}\``).join(' or ')
  return [
    `${name} Run this step with the \`${role.slug}\` agent when your tool can start one; otherwise read ${files} first and act as it says.`,
  ]
}

function gateLines(
  { check, maxRounds }: Extract<WorkflowNode, { kind: 'gate' }>,
  pass: string,
  fail: { text: string; back: boolean },
): string[] {
  const failed = fail.back ? `go back to ${fail.text}` : `go to ${fail.text}`
  const times = maxRounds === 1 ? 'once' : `${maxRounds} times`
  const counted = fail.back
    ? `${failed}, at most ${times}. After that, stop and ask the person.`
    : `${failed}.`
  const answers = (yes: string, no: string, then: string) =>
    `- ${yes}: go to ${pass}.\n- ${no}: ${then}`
  switch (check.kind) {
    // `workflowProblems` lets through one plain command only: the command holds no backtick.
    case 'command':
      return [`Run \`${check.command.trim()}\`.`, answers('It passes', 'It fails', counted)]
    case 'file':
      return [
        `Check that a file matching ${codeSpan(check.path.trim())} was created or changed since the workflow started.`,
        answers('It was', 'It was not', counted),
      ]
    case 'approval':
      return [
        `Stop and ask the person: ${line(check.question)} Wait for their answer; never answer for them.`,
        answers('They agree', 'They do not', `${failed}.`),
      ]
  }
}

/** A path as code, or as plain text when it holds a backtick, which a code span could not. */
const codeSpan = (text: string) =>
  text.includes('`') ? inlineMarkdown(text) : `\`${stripMarkers(text)}\``

const FENCE = /^ {0,3}(`{3,}|~{3,})/

/**
 * An instruction as Markdown that stays inside its step: outside a fenced block, a line that a
 * reader would take for a heading is escaped, and a block left open is closed.
 */
function instructionMarkdown(text: string): string {
  let fence: string | null = null
  const lines = blockMarkdown(text)
    .split('\n')
    .map((item) => {
      const [, mark = ''] = FENCE.exec(item) ?? []
      if (fence !== null) {
        const closes = mark[0] === fence[0] && mark.length >= fence.length
        if (closes && item.trim() === mark) fence = null
        return item
      }
      if (
        mark &&
        !(mark.startsWith('`') && item.slice(item.indexOf(mark) + mark.length).includes('`'))
      ) {
        fence = mark
        return item
      }
      // `# Title`, and the `===` or `---` that make a heading of the line above.
      return item.replace(/^(\s*)(#{1,6}(?=\s|$)|=+\s*$|-+\s*$)/, '$1\\$2')
    })
  return [...lines, ...(fence === null ? [] : [fence])].join('\n')
}
