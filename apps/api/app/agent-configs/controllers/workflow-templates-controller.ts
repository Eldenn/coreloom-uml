import type { HttpContext } from '@adonisjs/core/http'
import { templateWorkflow, WORKFLOW_TEMPLATES } from '@coreloom-uml/catalog'
import { serializeWorkflowTemplate } from '#app/agent-configs/serializers/agent-config-serializer'
import {
  createTemplate,
  removeTemplate,
  templatesOf,
  updateTemplate,
} from '#app/agent-configs/services/workflow-templates'
import {
  AGENT_WORKFLOWS_NOT_FOUND,
  agentWorkflowsEnabled,
} from '#app/agent-configs/services/workflows-flag'
import {
  createWorkflowTemplateFromBuiltinInput,
  createWorkflowTemplateFromTemplateInput,
  createWorkflowTemplateFromWorkflowInput,
  createWorkflowTemplateInput,
  updateWorkflowTemplateInput,
} from '#app/agent-configs/validators/agent-configs-input'
import type { ReadyWorkflowTemplateOutput } from '#app/agent-configs/validators/agent-configs-output'

const READY_MADE: ReadyWorkflowTemplateOutput[] = WORKFLOW_TEMPLATES.map((template) => {
  const { workflow, roles } = templateWorkflow(template, [])
  return {
    slug: template.slug,
    label: template.label,
    hint: template.hint,
    source: template.source,
    steps: workflow.graph.nodes.filter((node) => node.kind === 'step').length,
    graph: workflow.graph,
    roles: roles.map(({ slug, name }) => ({ slug, name })),
  }
})

const NOT_FOUND = { error: { message: 'Workflow template not found' } } as const

/** What a workflow starts from: the catalog's ready-made ones and the account's own. */
export default class WorkflowTemplatesController {
  async index({ auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentWorkflowsEnabled(user))) return response.notFound(AGENT_WORKFLOWS_NOT_FOUND)
    const own = await templatesOf(user)
    return response.ok({ templates: READY_MADE, own: own.map(serializeWorkflowTemplate) })
  }

  async store({ request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentWorkflowsEnabled(user))) return response.notFound(AGENT_WORKFLOWS_NOT_FOUND)

    const body = request.body()
    // Written here, not in a function: the typed client reads the bodies from this method.
    const input =
      'workflowId' in body
        ? await request.validateUsing(createWorkflowTemplateFromWorkflowInput)
        : 'builtin' in body
          ? await request.validateUsing(createWorkflowTemplateFromBuiltinInput)
          : 'templateId' in body
            ? await request.validateUsing(createWorkflowTemplateFromTemplateInput)
            : await request.validateUsing(createWorkflowTemplateInput)

    const result = await createTemplate(user, input)
    if ('notFound' in result) return response.notFound(NOT_FOUND)
    if ('refused' in result) return response.unprocessableEntity(result.refused)
    return response.created({ template: serializeWorkflowTemplate(result.template) })
  }

  async update({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentWorkflowsEnabled(user))) return response.notFound(AGENT_WORKFLOWS_NOT_FOUND)

    const input = await request.validateUsing(updateWorkflowTemplateInput)
    const result = await updateTemplate(Number(params.id), user, input)
    if ('notFound' in result) return response.notFound(NOT_FOUND)
    if ('refused' in result) return response.unprocessableEntity(result.refused)
    return response.ok({ template: serializeWorkflowTemplate(result.template) })
  }

  async destroy({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentWorkflowsEnabled(user))) return response.notFound(AGENT_WORKFLOWS_NOT_FOUND)

    if (!(await removeTemplate(Number(params.id), user))) return response.notFound(NOT_FOUND)
    return response.noContent()
  }
}
