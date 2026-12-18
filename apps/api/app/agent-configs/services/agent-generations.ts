import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { CATALOG_VERSION } from '@coreloom-uml/catalog'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { AGENT_GENERATIONS_KEPT } from '#app/agent-configs/constants/agent-config'
import AgentConfigGeneration from '#app/agent-configs/models/agent-config-generation'
import {
  type AgentConfigInputs,
  computeImpact,
  projectContext,
  render,
  sharedInputs,
  suggestSkills,
} from '#app/agent-configs/services/agent-context'
import { heldSkills } from '#app/agent-configs/services/agent-skills'
import {
  findOwnedAgentConfig,
  latestGeneration,
  toGenerate,
} from '#app/agent-configs/services/owned-agent-config'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import Project from '#app/projects/models/project'
import { loadComputedAffinities } from '#app/skills/services/skill-rule-scores'
import { suggestableSkills } from '#app/skills/services/skills-catalog'
import type User from '#app/users/models/user'

/**
 * Renders the configuration now for each project whose files are stale or were never made, or for
 * all of them when none is, with the skills that fit the rules held and those it holds. A project
 * whose files would not change gets no new generation, so its repository does not look out of
 * date. Keeps only the newest AGENT_GENERATIONS_KEPT generations of each project
 * (`POST …/generations`, `generate_files`). Null when the configuration is not the caller's.
 */
export async function createGenerations(
  configId: number,
  user: User,
  client?: TransactionClientContract,
): Promise<AgentConfigGeneration[] | null> {
  const skills = await suggestableSkills()
  // Computed affinities, behind their flag, once a run scored the current model and catalog.
  const computed = (await isFeatureEnabled(FeatureFlagKey.ComputedSkillAffinities, user))
    ? await loadComputedAffinities()
    : null
  return (client ?? db).transaction(async (trx) => {
    const config = await findOwnedAgentConfig(configId, user, trx)
    if (!config) return null
    // Held until the generations are stored: a project deleted meanwhile waits.
    const projects = await Project.query({ client: trx })
      .where('agentConfigId', config.id)
      .orderBy('id', 'asc')
      .forShare()
    const shared = await sharedInputs(config)
    const held = await heldSkills(config.id, trx)

    const renders: {
      projectId: number | null
      inputs: AgentConfigInputs
      impact: ReturnType<typeof computeImpact>
    }[] = []
    for (const project of projects.length > 0 ? projects : [null]) {
      const projectId = project?.id ?? null
      const inputs = { ...shared, project: await projectContext(config, project) }
      const impact = computeImpact(config, inputs, await latestGeneration(config, projectId))
      renders.push({ projectId, inputs, impact })
    }

    const created: AgentConfigGeneration[] = []
    for (const { projectId, inputs } of toGenerate(renders)) {
      const output = render(inputs)
      created.push(
        await AgentConfigGeneration.create(
          {
            agentConfigId: config.id,
            projectId,
            revision: config.revision,
            catalogVersion: CATALOG_VERSION,
            inputs,
            files: output.files,
            recommendations: output.recommendations,
            roles: output.roles,
            skills: { ...suggestSkills(inputs, skills, computed ?? undefined), ...held },
          },
          { client: trx },
        ),
      )
      await pruneGenerations(config.id, projectId, trx)
    }
    return created
  })
}

async function pruneGenerations(
  agentConfigId: number,
  projectId: number | null,
  trx: TransactionClientContract,
) {
  const ofProject = () => {
    const query = AgentConfigGeneration.query({ client: trx }).where('agentConfigId', agentConfigId)
    return projectId === null ? query.whereNull('projectId') : query.where('projectId', projectId)
  }
  const kept = ofProject().select('id').orderBy('id', 'desc').limit(AGENT_GENERATIONS_KEPT)
  await ofProject().whereNotIn('id', kept).delete()
}
