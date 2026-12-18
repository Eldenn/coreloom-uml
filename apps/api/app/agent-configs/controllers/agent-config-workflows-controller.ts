import type { HttpContext } from '@adonisjs/core/http'
import { serializeAgentWorkflow } from '#app/agent-configs/serializers/agent-config-serializer'
import {
  createWorkflow,
  removeWorkflow,
  updateWorkflow,
  type WorkflowOutcome,
} from '#app/agent-configs/services/agent-workflows'
import {
  AGENT_WORKFLOW_SLUG_TAKEN,
  agentConfigImpacts,
} from '#app/agent-configs/services/owned-agent-config'
import {
  AGENT_WORKFLOWS_NOT_FOUND,
  agentWorkflowsEnabled,
} from '#app/agent-configs/services/workflows-flag'
import {
  createAgentWorkflowFromOwnTemplateInput,
  createAgentWorkflowFromTemplateInput,
  createAgentWorkflowInput,
  updateAgentWorkflowInput,
} from '#app/agent-configs/validators/agent-configs-input'

/** The workflow as the routes answer it, with what regenerating would change. */
async function described({ config, workflow }: Extract<WorkflowOutcome, { workflow: unknown }>) {
  // Loads the roles and the tools too, which `missing` is read from.
  const impacts = await agentConfigImpacts(config)
  return { workflow: serializeAgentWorkflow(workflow, config), impacts }
}

/** Workflows of a configuration: drawn by the owner or started from a template. */
export default class AgentConfigWorkflowsController {
  async store({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentWorkflowsEnabled(user))) return response.notFound(AGENT_WORKFLOWS_NOT_FOUND)

    const body = request.body()
    const input =
      'template' in body
        ? await request.validateUsing(createAgentWorkflowFromTemplateInput)
        : 'templateId' in body
          ? await request.validateUsing(createAgentWorkflowFromOwnTemplateInput)
          : await request.validateUsing(createAgentWorkflowInput)

    const result = await createWorkflow(params.id, user, input)
    if ('notFound' in result) return response.notFound(result.notFound)
    if ('refused' in result) return response.unprocessableEntity(result.refused)
    if ('conflict' in result) return response.conflict(AGENT_WORKFLOW_SLUG_TAKEN)
    return response.created({
      ...(await described(result)),
      ledInstead: result.ledInstead ?? [],
    })
  }

  /** Omitted fields keep their value; the whole workflow is checked again. */
  async update({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentWorkflowsEnabled(user))) return response.notFound(AGENT_WORKFLOWS_NOT_FOUND)

    const input = await request.validateUsing(updateAgentWorkflowInput)

    const result = await updateWorkflow(params.id, Number(params.workflowId), user, input)
    if ('notFound' in result) return response.notFound(result.notFound)
    if ('refused' in result) return response.unprocessableEntity(result.refused)
    if ('conflict' in result) return response.conflict(AGENT_WORKFLOW_SLUG_TAKEN)
    return response.ok(await described(result))
  }

  async destroy({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentWorkflowsEnabled(user))) return response.notFound(AGENT_WORKFLOWS_NOT_FOUND)

    const notFound = await removeWorkflow(params.id, Number(params.workflowId), user)
    if (notFound) return response.notFound(notFound)
    return response.noContent()
  }
}
