import type { HttpContext } from '@adonisjs/core/http'
import { setProjectAgentConfig } from '#app/agent-configs/services/agent-config-writes'
import { AGENT_CONFIG_NOT_FOUND } from '#app/agent-configs/services/owned-agent-config'
import { setProjectAgentConfigInput } from '#app/agent-configs/validators/agent-configs-input'
import { serializeProject } from '#app/projects/serializers/project-serializer'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'

/** The agent conventions a project follows: existing ones, which other projects may follow too. */
export default class ProjectAgentConfigController {
  /** `PUT /projects/:id/agent-config`: picks them, replaces them, or leaves the project without any. */
  async update({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const { agentConfigId } = await request.validateUsing(setProjectAgentConfigInput)

    const result = await setProjectAgentConfig(params.id, agentConfigId, user)
    if ('notFound' in result) return response.notFound(AGENT_CONFIG_NOT_FOUND)
    const project = await findOwnedProject(params.id, user, { withCounts: true })
    if ('projectNotFound' in result || !project) return response.notFound(PROJECT_NOT_FOUND)

    return response.ok({ project: serializeProject(project) })
  }
}
