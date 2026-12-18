import type { HttpContext } from '@adonisjs/core/http'
import AgentConfig from '#app/agent-configs/models/agent-config'
import { serializeAgentConfig } from '#app/agent-configs/serializers/agent-config-serializer'
import {
  createAgentConfig,
  deleteAgentConfig,
  updateAgentConfig,
} from '#app/agent-configs/services/agent-config-writes'
import {
  AGENT_CONFIG_NOT_FOUND,
  describeAgentConfig,
  findOwnedAgentConfig,
  PROJECT_HAS_AGENT_CONFIG,
} from '#app/agent-configs/services/owned-agent-config'
import {
  createAgentConfigInput,
  listAgentConfigsInput,
  updateAgentConfigInput,
} from '#app/agent-configs/validators/agent-configs-input'
import { PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'
import { likePattern } from '#app/shared/database/like-pattern'
import { paginate } from '#app/shared/pagination/paginate'

/**
 * Agent conventions: owner-scoped configurations, each followed by any number of the owner's projects
 * (a project follows at most one) or by none.
 */
export default class AgentConfigController {
  async index({ request, auth, response }: HttpContext) {
    const { page, perPage, projectId, search } = await request.validateUsing(listAgentConfigsInput)
    const user = auth.getUserOrFail()

    const query = AgentConfig.query()
      .where('userId', user.id)
      .preload('projects', (projects) => projects.orderBy('id', 'asc'))
      .orderBy('updatedAt', 'desc')
      .orderBy('id', 'desc')
    if (projectId) query.whereHas('projects', (projects) => projects.where('id', projectId))
    if (search) query.whereILike('name', likePattern(search))

    return response.ok(await paginate(query, { page, perPage }, serializeAgentConfig))
  }

  async store({ request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const input = await request.validateUsing(createAgentConfigInput)

    const created = await createAgentConfig(user, input)
    if ('notFound' in created) return response.notFound(PROJECT_NOT_FOUND)
    if ('conflict' in created) return response.conflict(PROJECT_HAS_AGENT_CONFIG)

    return response.created(await describeAgentConfig(created.config))
  }

  async show({ params, auth, response }: HttpContext) {
    const config = await findOwnedAgentConfig(params.id, auth.getUserOrFail())
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)

    return response.ok(await describeAgentConfig(config))
  }

  /** Omitted fields are left as is. */
  async update({ params, request, auth, response }: HttpContext) {
    const input = await request.validateUsing(updateAgentConfigInput)
    const result = await updateAgentConfig(params.id, auth.getUserOrFail(), input)

    if ('notFound' in result) return response.notFound(AGENT_CONFIG_NOT_FOUND)
    return response.ok(await describeAgentConfig(result.config))
  }

  /** Its ready-made rules, rules, roles and generations go with it. */
  async destroy({ params, auth, response }: HttpContext) {
    const config = await findOwnedAgentConfig(params.id, auth.getUserOrFail())
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)

    await deleteAgentConfig(config)

    return response.noContent()
  }
}
