import type { HttpContext } from '@adonisjs/core/http'
import { serializeAgentTeam } from '#app/agent-configs/serializers/agent-config-serializer'
import {
  createTeam,
  removeTeam,
  setHead,
  updateTeam,
} from '#app/agent-configs/services/agent-teams'
import { agentConfigImpacts } from '#app/agent-configs/services/owned-agent-config'
import { AGENT_TEAMS_NOT_FOUND, agentTeamsEnabled } from '#app/agent-configs/services/teams-flag'
import {
  createAgentTeamInput,
  updateAgentHeadInput,
  updateAgentTeamInput,
} from '#app/agent-configs/validators/agent-configs-input'

/** Teams of a configuration's agents, and the role its main session takes. */
export default class AgentConfigTeamsController {
  async store({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentTeamsEnabled(user))) return response.notFound(AGENT_TEAMS_NOT_FOUND)

    const result = await createTeam(
      params.id,
      user,
      await request.validateUsing(createAgentTeamInput),
    )
    if ('notFound' in result) return response.notFound(result.notFound)
    if ('refused' in result) return response.unprocessableEntity(result.refused)
    // Loads the roles too, which the team's agents are read from.
    const impacts = await agentConfigImpacts(result.config)
    return response.created({ team: serializeAgentTeam(result.team, result.config), impacts })
  }

  /** Omitted fields keep their value; the whole team is checked again. */
  async update({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentTeamsEnabled(user))) return response.notFound(AGENT_TEAMS_NOT_FOUND)

    const result = await updateTeam(
      params.id,
      Number(params.teamId),
      user,
      await request.validateUsing(updateAgentTeamInput),
    )
    if ('notFound' in result) return response.notFound(result.notFound)
    if ('refused' in result) return response.unprocessableEntity(result.refused)
    const impacts = await agentConfigImpacts(result.config)
    return response.ok({ team: serializeAgentTeam(result.team, result.config), impacts })
  }

  /** Its agents stay in the configuration. */
  async destroy({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentTeamsEnabled(user))) return response.notFound(AGENT_TEAMS_NOT_FOUND)

    const notFound = await removeTeam(params.id, Number(params.teamId), user)
    if (notFound) return response.notFound(notFound)
    return response.noContent()
  }

  /** The role the main session takes; null for none. */
  async updateHead({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentTeamsEnabled(user))) return response.notFound(AGENT_TEAMS_NOT_FOUND)

    const { role } = await request.validateUsing(updateAgentHeadInput)
    const result = await setHead(params.id, user, role)
    if ('notFound' in result) return response.notFound(result.notFound)
    if ('refused' in result) return response.unprocessableEntity(result.refused)
    return response.ok({ head: result.head, impacts: await agentConfigImpacts(result.config) })
  }
}
