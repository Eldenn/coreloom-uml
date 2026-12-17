import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigGeneration from '#app/agent-configs/models/agent-config-generation'
import {
  serializeAgentConfigDetail,
  serializeAgentGenerationSummary,
} from '#app/agent-configs/serializers/agent-config-serializer'
import { listConfigDiagrams } from '#app/agent-configs/services/agent-config-diagrams'
import {
  computeImpact,
  projectContext,
  sharedInputs,
} from '#app/agent-configs/services/agent-context'
import { linkedProjects } from '#app/agent-configs/services/project-link'
import type { AgentConfigImpactOutput } from '#app/agent-configs/validators/agent-configs-output'
import Project from '#app/projects/models/project'
import { assertOwner } from '#app/shared/authorization/assert-owner'
import type User from '#app/users/models/user'

export const AGENT_CONFIG_NOT_FOUND = {
  error: { message: 'Agent configuration not found' },
} as const
export const PROJECT_HAS_AGENT_CONFIG = {
  error: { message: 'This project already has an agent configuration' },
} as const
export const AGENT_RULE_NOT_FOUND = { error: { message: 'Rule not found' } } as const
export const AGENT_ROLE_NOT_FOUND = { error: { message: 'Role not found' } } as const
export const AGENT_ROLE_SLUG_TAKEN = {
  error: { message: 'A role with this slug already exists' },
} as const
export const AGENT_TEAM_NOT_FOUND = { error: { message: 'Team not found' } } as const
export const AGENT_WORKFLOW_NOT_FOUND = { error: { message: 'Workflow not found' } } as const
export const AGENT_WORKFLOW_SLUG_TAKEN = {
  error: { message: 'A workflow with this slug already exists' },
} as const
export const AGENT_TOOL_NOT_FOUND = { error: { message: 'Tool not found' } } as const
export const AGENT_TOOL_SLUG_TAKEN = {
  error: { message: 'A tool with this slug already exists' },
} as const
export const AGENT_GENERATION_NOT_FOUND = { error: { message: 'Generation not found' } } as const

/**
 * The configuration with this id if `user` owns it, else null — callers answer 404 either way.
 * Inside a transaction, the row is locked until it ends.
 */
export async function findOwnedAgentConfig(
  id: number,
  user: User,
  client?: TransactionClientContract,
): Promise<AgentConfig | null> {
  const query = AgentConfig.query({ client }).where('id', id)
  if (client) query.forUpdate()
  const config = await query.first()
  if (!config || !assertOwner(config, user)) return null
  return config
}

/** Whether this project already follows agent conventions. */
export async function projectHasAgentConfig(projectId: number): Promise<boolean> {
  return (await Project.find(projectId))?.agentConfigId != null
}

/**
 * The newest generation made for one project, or outside any (`null`). Never the configuration's
 * newest whatever its project: it would hold another project's architecture.
 */
export function latestGeneration(
  config: AgentConfig,
  projectId: number | null,
): Promise<AgentConfigGeneration | null> {
  const query = AgentConfigGeneration.query().where('agentConfigId', config.id)
  if (projectId === null) query.whereNull('projectId')
  else query.where('projectId', projectId)
  return query.orderBy('id', 'desc').first()
}

/**
 * The newest generation of a configuration asked for by itself: its one project's, or the one made
 * outside any. `several` when many projects follow it, since nothing says whose files are wanted.
 */
export async function soleGeneration(
  config: AgentConfig,
): Promise<
  { generation: AgentConfigGeneration | null } | { several: { id: number; name: string }[] }
> {
  const projects = await linkedProjects(config)
  if (projects.length > 1) return { several: projects.map(({ id, name }) => ({ id, name })) }
  return { generation: await latestGeneration(config, projects[0]?.id ?? null) }
}

/** The 409 of a configuration asked for by itself while several projects follow it. */
export function projectRequired(projects: { id: number; name: string }[]) {
  const names = projects.map(({ id, name }) => `${id} (${name})`).join(', ')
  return {
    error: {
      message:
        `Several projects follow these agent conventions: ${names}. ` +
        'Pull the files of one with "coreloom-uml pull --project <id>".',
      reason: 'project_required' as const,
      projects,
    },
  }
}

/** Records a change to what the files are rendered from. */
export async function bumpRevision(config: AgentConfig, client: TransactionClientContract) {
  config.useTransaction(client)
  config.revision += 1
  await config.save()
}

/**
 * What regenerating now would change for each project that follows the configuration, or outside
 * any when none does.
 *
 * ponytail: two renders and a few queries per project on each write; answer it on its own route if
 * conventions shared by dozens of projects get slow.
 */
export async function agentConfigImpacts(config: AgentConfig): Promise<AgentConfigImpactOutput[]> {
  const shared = await sharedInputs(config)
  const projects = await linkedProjects(config)
  const impacts: AgentConfigImpactOutput[] = []
  for (const project of projects.length > 0 ? projects : [null]) {
    const latest = await latestGeneration(config, project?.id ?? null)
    const inputs = latest && { ...shared, project: await projectContext(config, project) }
    impacts.push({
      project: project && { id: project.id, name: project.name },
      latestGeneration: latest && serializeAgentGenerationSummary(latest),
      impact: inputs && computeImpact(config, inputs, latest),
    })
  }
  return impacts
}

/**
 * Loads the tools, in id order, each with the variables that have a value: the name, the hint and
 * the date only, never the sealed column.
 */
export async function loadToolsWithValues(config: AgentConfig) {
  await config.load('tools', (query) =>
    query
      .orderBy('id', 'asc')
      .preload('values', (values) =>
        values
          .select('id', 'agent_config_tool_id', 'name', 'value_hint', 'updated_at')
          .orderBy('name', 'asc'),
      ),
  )
}

/** The body most endpoints answer with: the configuration in full and its impacts. */
/** The projects a generation makes files for: those whose files are stale or missing, else all. */
export function toGenerate<T extends { impact: { stale: boolean } | null }>(items: T[]): T[] {
  const needed = items.filter(({ impact }) => impact === null || impact.stale)
  return needed.length > 0 ? needed : items
}

export async function describeAgentConfig(config: AgentConfig) {
  const impacts = await agentConfigImpacts(config)
  await config.load('skills', (query) => query.preload('skill'))
  await loadToolsWithValues(config)
  return {
    config: serializeAgentConfigDetail(config, await listConfigDiagrams(config)),
    impacts,
  }
}
