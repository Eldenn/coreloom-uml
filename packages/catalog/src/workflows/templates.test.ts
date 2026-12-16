import { describe, expect, it } from 'vitest'
import { ROLE_PRESETS } from '../roles/presets/index.ts'
import { workflowProblems } from './problems.ts'
import { templateWorkflow, WORKFLOW_TEMPLATES } from './templates.ts'
import { workflowSchema } from './workflow.ts'

const CHECKS = ['pnpm lint', 'pnpm test']

describe.each(
  WORKFLOW_TEMPLATES.map((template) => [template.slug, template] as const),
)('template %s', (_, template) => {
  it('is finished once the repository has checks', () => {
    const { workflow } = templateWorkflow(template, CHECKS)
    expect(workflowSchema.parse(workflow)).toEqual(workflow)
    expect(workflowProblems(workflow)).toEqual([])
    const commands = workflow.graph.nodes.flatMap((node) =>
      node.kind === 'gate' && node.check.kind === 'command' ? [node.check.command] : [],
    )
    expect(commands.length).toBeGreaterThan(0)
    expect(new Set(commands)).toEqual(new Set(['pnpm test']))
  })

  it('only lacks its command without them', () => {
    const { workflow } = templateWorkflow(template, [])
    expect(workflowSchema.safeParse(workflow).success).toBe(true)
    expect(new Set(workflowProblems(workflow).map((problem) => problem.code))).toEqual(
      new Set(['invalid_command']),
    )
  })

  it('brings the ready-made role of each of its steps, once', () => {
    const { workflow, roles } = templateWorkflow(template, CHECKS)
    const named = new Set(
      workflow.graph.nodes.flatMap((node) =>
        node.kind === 'step' && node.role ? [node.role] : [],
      ),
    )
    expect(roles.map((role) => role.slug).sort()).toEqual([...named].sort())
    for (const slug of named) {
      expect(ROLE_PRESETS.some((preset) => preset.slug === slug)).toBe(true)
    }
  })

  it('says where a method was read', () => {
    if (template.source === null) return
    expect(template.source.url).toMatch(/^https:\/\//)
    expect(template.label.en).toMatch(/^Inspired by /)
  })
})

describe('WORKFLOW_TEMPLATES', () => {
  it('can be told apart', () => {
    const unique = (values: string[]) => expect(new Set(values).size).toBe(values.length)
    unique(WORKFLOW_TEMPLATES.map((template) => template.slug))
    unique(WORKFLOW_TEMPLATES.map((template) => template.workflow.description))
  })
})
