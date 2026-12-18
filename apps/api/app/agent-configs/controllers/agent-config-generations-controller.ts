import type { HttpContext } from '@adonisjs/core/http'
import AgentConfigGeneration from '#app/agent-configs/models/agent-config-generation'
import {
  serializeAgentGeneration,
  serializeAgentGenerationSummary,
} from '#app/agent-configs/serializers/agent-config-serializer'
import { createGenerations } from '#app/agent-configs/services/agent-generations'
import { heldSkillFiles } from '#app/agent-configs/services/agent-skills'
import {
  AGENT_CONFIG_NOT_FOUND,
  AGENT_GENERATION_NOT_FOUND,
  findOwnedAgentConfig,
  latestGeneration,
  projectRequired,
  soleGeneration,
} from '#app/agent-configs/services/owned-agent-config'
import { listAgentGenerationsInput } from '#app/agent-configs/validators/agent-configs-input'
import type { AgentGenerationSkillFilesOutput } from '#app/agent-configs/validators/agent-configs-output'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'
import { paginate } from '#app/shared/pagination/paginate'

/**
 * Generations: frozen renders of a configuration. A new one is always rendered from the current
 * state, never merged with an older one; `latest` is what the CLI pulls.
 */
export default class AgentConfigGenerationsController {
  /**
   * Renders synchronously, for each project whose files are stale or were never made (all of them
   * when none is), with the skills that fit the rules held; only the newest
   * AGENT_GENERATIONS_KEPT generations of each project are kept.
   */
  async store({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()

    const generations = await createGenerations(params.id, user)
    if (!generations) return response.notFound(AGENT_CONFIG_NOT_FOUND)

    return response.created({ generations: generations.map(serializeAgentGeneration) })
  }

  /** Newest first, without the files' content. */
  async index({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const config = await findOwnedAgentConfig(params.id, user)
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)

    const { page, perPage, projectId } = await request.validateUsing(listAgentGenerationsInput)
    const query = AgentConfigGeneration.query()
      .where('agentConfigId', config.id)
      .orderBy('id', 'desc')
    if (projectId) query.where('projectId', projectId)

    return response.ok(await paginate(query, { page, perPage }, serializeAgentGenerationSummary))
  }

  /** Its one project's, or the one made outside any; 409 when several projects follow it. */
  async latest({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const config = await findOwnedAgentConfig(params.id, user)
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)

    const sole = await soleGeneration(config)
    if ('several' in sole) return response.conflict(projectRequired(sole.several))
    if (!sole.generation) return response.notFound(AGENT_GENERATION_NOT_FOUND)

    return response.ok({ generation: serializeAgentGeneration(sole.generation) })
  }

  /**
   * `GET /projects/:id/agent-config/generations/latest`: the latest generation made for the project,
   * of the configuration it follows now.
   */
  async latestOfProject({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const config =
      project.agentConfigId && (await findOwnedAgentConfig(project.agentConfigId, user))
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)

    const generation = await latestGeneration(config, project.id)
    if (!generation) return response.notFound(AGENT_GENERATION_NOT_FOUND)

    return response.ok({ generation: serializeAgentGeneration(generation) })
  }

  async show({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const config = await findOwnedAgentConfig(params.id, user)
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)

    const generation = await AgentConfigGeneration.query()
      .where('agentConfigId', config.id)
      .where('id', params.generationId)
      .first()
    if (!generation) return response.notFound(AGENT_GENERATION_NOT_FOUND)

    return response.ok({ generation: serializeAgentGeneration(generation) })
  }

  /** The files of the generation's held skills, from the copies it recorded. */
  async skillFiles({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const config = await findOwnedAgentConfig(params.id, user)
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)

    const generation = await AgentConfigGeneration.query()
      .where('agentConfigId', config.id)
      .where('id', params.generationId)
      .first()
    if (!generation) return response.notFound(AGENT_GENERATION_NOT_FOUND)

    const output: AgentGenerationSkillFilesOutput = {
      files: await heldSkillFiles(generation.skills.copies ?? [], generation.inputs.targets),
    }
    return response.ok(output)
  }
}
