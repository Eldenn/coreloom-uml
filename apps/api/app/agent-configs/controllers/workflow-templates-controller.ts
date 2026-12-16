import type { HttpContext } from '@adonisjs/core/http'
import { templateWorkflow, WORKFLOW_TEMPLATES } from '@coreloom-uml/catalog'
import {
  AGENT_WORKFLOWS_NOT_FOUND,
  agentWorkflowsEnabled,
} from '#app/agent-configs/services/workflows-flag'
import type { WorkflowTemplateOutput } from '#app/agent-configs/validators/agent-configs-output'

const TEMPLATES: WorkflowTemplateOutput[] = WORKFLOW_TEMPLATES.map((template) => {
  const { workflow, roles } = templateWorkflow(template, [])
  return {
    slug: template.slug,
    label: template.label,
    hint: template.hint,
    source: template.source,
    steps: workflow.graph.nodes.filter((node) => node.kind === 'step').length,
    roles: roles.map(({ slug, name }) => ({ slug, name })),
  }
})

/** The catalog's ready-made workflows, at the server's version. */
export default class WorkflowTemplatesController {
  async index({ auth, response }: HttpContext) {
    if (!(await agentWorkflowsEnabled(auth.getUserOrFail()))) {
      return response.notFound(AGENT_WORKFLOWS_NOT_FOUND)
    }
    return response.ok({ templates: TEMPLATES })
  }
}
