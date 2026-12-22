import { describe, expect, it } from 'vitest'
import { GITHUB_CLI_TOOL } from '../cli-tools.ts'
import type { AgentTool } from '../tools.ts'
import type { GateCheck, Workflow, WorkflowNode } from '../workflows/workflow.ts'
import { MARKER_PREFIX } from './markdown.ts'
import { renderWorkflow, type WorkflowTeam } from './workflow.ts'

const at = { x: 0, y: 0 }
const linear: AgentTool = {
  slug: 'linear',
  name: 'Linear',
  kind: 'mcp-http',
  url: 'https://mcp.linear.app/mcp',
  headers: [],
  env: [],
  instructions: null,
  source: 'custom',
} as unknown as AgentTool
const developer = {
  slug: 'developer',
  name: 'Developer',
  files: ['.claude/agents/developer.md'],
}

type Step = Extract<WorkflowNode, { kind: 'step' }>
const code: Step = {
  id: 'code',
  kind: 'step',
  name: 'Code',
  position: at,
  instruction: 'Carry out the plan.',
  role: 'developer',
  team: null,
  tools: [],
}

/** One step, one gate and an end; `fail` leads back to the step unless told otherwise. */
function workflow({
  step = {},
  check = { kind: 'command', command: 'pnpm test' },
  nodes = [],
  fail = 'code',
}: {
  step?: Partial<Step>
  check?: GateCheck
  nodes?: WorkflowNode[]
  fail?: string
} = {}): Workflow {
  return {
    slug: 'feature',
    name: 'Feature',
    description: 'Use for a new feature or a change in behaviour.',
    graph: {
      nodes: [
        {
          id: 'start',
          kind: 'start',
          name: 'Start',
          position: at,
          trigger: 'A ticket asks for a feature or a change in behaviour.',
          tool: 'linear',
        },
        { ...code, ...step },
        { id: 'gate', kind: 'gate', name: 'Tests', position: at, check, maxRounds: 3 },
        {
          id: 'end',
          kind: 'end',
          name: 'Pull request',
          position: at,
          outcome: 'A pull request linked to its ticket.',
        },
        ...nodes,
      ],
      edges: [
        { id: '1', source: 'start', output: 'next', target: 'code' },
        { id: '2', source: 'code', output: 'next', target: 'gate' },
        { id: '3', source: 'gate', output: 'pass', target: 'end' },
        { id: '4', source: 'gate', output: 'fail', target: fail },
      ],
      notes: [],
      groups: [],
    },
  }
}
const CONTEXT = { roles: [developer], tools: [linear] }

describe('renderWorkflow', () => {
  it('the skill reads as the plan says', () => {
    expect(renderWorkflow(workflow(), CONTEXT)).toBe(
      `---
name: "workflow-feature"
description: "Use for a new feature or a change in behaviour."
---

# Feature

Follow the steps below in order, one at a time, and say which step you are starting. The rules of AGENTS.md hold at every step. Do not skip a step or a check: when you cannot do one, stop and ask the person. When a step's agent cannot write files, save for it the document it hands back.

Starts when: A ticket asks for a feature or a change in behaviour. Read it with **Linear** (MCP server \`linear\`).

## 1. Code

Agent: **Developer**. Run this step with the \`developer\` agent when your tool can start one; otherwise read \`.claude/agents/developer.md\` first and act as it says.

> Carry out the plan.

Next: step 2.

## 2. Check: Tests

Run \`pnpm test\`.

- It passes: go to the end.
- It fails: go back to step 1, at most 3 times. After that, stop and ask the person.

## End: Pull request

Hand back: A pull request linked to its ticket.`,
    )
  })

  it('writes a file check and an approval in their own words', () => {
    const file = renderWorkflow(
      workflow({ check: { kind: 'file', path: 'docs/plans/*.md' } }),
      CONTEXT,
    )
    expect(file).toContain(
      'Check that a file matching `docs/plans/*.md` was created or changed since the workflow started.\n\n- It was: go to the end.\n- It was not: go back to step 1, at most 3 times.',
    )
    const approval = renderWorkflow(
      workflow({ check: { kind: 'approval', question: 'Is this *plan* right?' } }),
      CONTEXT,
    )
    expect(approval).toContain(
      'Stop and ask the person: Is this \\*plan\\* right? Wait for their answer; never answer for them.\n\n- They agree: go to the end.\n- They do not: go back to step 1.\n',
    )
  })

  it('names the ends when there are several, and goes forward without a count', () => {
    const abandoned: WorkflowNode = {
      id: 'abandoned',
      kind: 'end',
      name: 'Abandoned',
      position: at,
      outcome: 'Say why.',
    }
    const text = renderWorkflow(workflow({ nodes: [abandoned], fail: 'abandoned' }), CONTEXT)
    expect(text).toContain('- It passes: go to the end "Pull request".')
    expect(text).toContain('- It fails: go to the end "Abandoned".')
    expect(text).toContain('## End: Abandoned')
  })

  it('counts the rounds of a loop that goes through a step of its own', () => {
    const fix: WorkflowNode = { ...code, id: 'fix', name: 'Fix' }
    const drawn = workflow({ nodes: [fix], fail: 'fix' })
    const gate = drawn.graph.nodes.find((node) => node.kind === 'gate')
    drawn.graph.edges.push({ id: 'again', source: 'fix', output: 'next', target: gate?.id ?? '' })
    expect(renderWorkflow(drawn, CONTEXT)).toContain(
      '- It fails: go to step 3, at most 3 times. After that, stop and ask the person.',
    )
  })

  it.each([
    '# 9. Fake\n<b>x</b>\ncoreloom-uml:begin\n  ## 10. Fake\n9. Fake\n====\n```\n# kept\n```',
    'Run:\n```sh\npnpm build',
    '- ```sh\n  pnpm test\n  ```\n\n## 9. Fake',
    '- # 9. Fake\n\n> ## 10. Fake\n\n    # a comment',
    'One\r\n\r\n## 9. Fake\r## 10. Fake\u2028## 11. Fake',
  ])('an instruction cannot leave its step: %j', (instruction) => {
    const plain = renderWorkflow(workflow({ step: { instruction: 'Plain.' } }), CONTEXT)
    const text = renderWorkflow(workflow({ step: { instruction } }), CONTEXT)
    // Every line of it is quoted, and a quote ends what it opens: the rest of the file is the same.
    const outside = (skill: string) => skill.split('\n').filter((item) => !item.startsWith('>'))
    expect(outside(text)).toEqual(outside(plain))
    expect(text).not.toMatch(/(^|[^\\])<b>/m)
    expect(text).not.toContain(MARKER_PREFIX)
  })

  it('a role or a tool the configuration does not hold is left out', () => {
    const text = renderWorkflow(workflow({ step: { tools: ['figma'] } }), { roles: [], tools: [] })
    expect(text).not.toContain('Agent:')
    expect(text).not.toContain('Tools:')
    expect(text).not.toContain('Read it with')
  })

  it('names a command line tool by its command', () => {
    const text = renderWorkflow(workflow({ step: { tools: ['github-cli'] } }), {
      ...CONTEXT,
      tools: [GITHUB_CLI_TOOL],
    })
    expect(text).toContain('Tools: **GitHub CLI** (command `gh`).')
  })

  it('names the tools of a step', () => {
    const text = renderWorkflow(workflow({ step: { tools: ['linear'] } }), CONTEXT)
    expect(text).toContain('\n\nTools: **Linear** (MCP server `linear`).\n\n')
  })

  it('names a node left without a name by what it is', () => {
    expect(renderWorkflow(workflow({ step: { name: ' ' } }), CONTEXT)).toContain('## 1. Step\n')
  })
})

describe('a step given to an agent of the chart', () => {
  const rendered = (place: 'lead' | 'head') =>
    renderWorkflow(workflow(), { ...CONTEXT, roles: [{ ...developer, place }] })

  it('asks a lead to do it alone: the step was not given to its team', () => {
    expect(rendered('lead')).toContain(
      ' first and act as it says. Tell it to work alone, without its team.\n',
    )
  })

  it('is done by the main session when it holds that role', () => {
    expect(rendered('head')).toContain(
      `\n\nAgent: **${developer.name}**. That is you, the main session: do this step yourself, and start no agent for it.\n\n`,
    )
  })
})

describe('a step given to a team', () => {
  const step = { role: null, team: 'dev' }
  const lead = { slug: 'architect', name: 'Architect' }
  const rendered = (teams: WorkflowTeam[]) =>
    renderWorkflow(workflow({ step }), { ...CONTEXT, teams })

  it('goes to its lead, as AGENTS.md says', () => {
    expect(rendered([{ slug: 'dev', name: 'Development', lead }])).toContain(
      "\n\nTeam: **Development**, led by **Architect**. Hand this step to it as the `Teams` section of AGENTS.md says: the `architect` agent gets this step's instruction and what the earlier steps produced, and does this step only.\n\n",
    )
  })

  it('only names the team when no agent has a file', () => {
    expect(rendered([{ slug: 'dev', name: 'Development', lead: null }])).toContain(
      '\n\nTeam: **Development**.\n\n',
    )
  })

  it('goes to nobody once the team is gone', () => {
    expect(rendered([])).not.toContain('Team:')
  })
})
