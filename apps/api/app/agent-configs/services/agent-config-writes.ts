import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Target, Workflow, WorkflowGraph } from '@coreloom-uml/catalog'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigReadyRule from '#app/agent-configs/models/agent-config-ready-rule'
import AgentConfigRole from '#app/agent-configs/models/agent-config-role'
import AgentConfigRule from '#app/agent-configs/models/agent-config-rule'
import AgentConfigSkill from '#app/agent-configs/models/agent-config-skill'
import AgentConfigWorkflow from '#app/agent-configs/models/agent-config-workflow'
import {
  type MergeChoices,
  type MergeOutcome,
  type MergeSource,
  mergeSources,
} from '#app/agent-configs/services/agent-config-merge'
import { insertTeams } from '#app/agent-configs/services/agent-teams'
import { withoutTools } from '#app/agent-configs/services/agent-workflows'
import { findOwnedAgentConfig } from '#app/agent-configs/services/owned-agent-config'
import { agentRolesEnabled } from '#app/agent-configs/services/roles-flag'
import { agentTeamsEnabled } from '#app/agent-configs/services/teams-flag'
import { agentWorkflowsEnabled } from '#app/agent-configs/services/workflows-flag'
import Project from '#app/projects/models/project'
import { assertOwner } from '#app/shared/authorization/assert-owner'
import type User from '#app/users/models/user'

/*
 * The writes of the agent conventions routes, shared with the assistant's accepted actions, which
 * run them inside their own transaction (`client`).
 */

/**
 * Makes an owned project follow existing agent conventions of `user`, or none (`null`)
 * (`PUT /projects/:id/agent-config`, `set_project_agent_config`): the only way a link changes. The
 * revision stays as it is, since nothing the projects share changed. The configuration is locked
 * before the project, as everywhere both are.
 */
export async function setProjectAgentConfig(
  projectId: number,
  agentConfigId: number | null,
  user: User,
  client?: TransactionClientContract,
): Promise<{ projectNotFound: true } | { notFound: true } | { project: Project }> {
  return (client ?? db).transaction(async (trx) => {
    if (agentConfigId !== null && !(await findOwnedAgentConfig(agentConfigId, user, trx)))
      return { notFound: true as const }
    const project = await Project.query({ client: trx }).where('id', projectId).forUpdate().first()
    if (!project || !assertOwner(project, user)) return { projectNotFound: true as const }
    project.agentConfigId = agentConfigId
    await project.save()
    return { project }
  })
}

/** Blank notes are stored as none; omitted notes stay omitted. */
export function cleanNotes(notes: string | null | undefined) {
  return notes === undefined ? undefined : notes?.trim() ? notes : null
}

export type CreateAgentConfigFields = {
  name: string
  projectId?: number | null
  targets: Target[]
  notes?: string | null
}

/**
 * Creates agent conventions of `user`, in `projectId` when given (`POST /agent-configs`,
 * `create_agent_config`): `notFound` when that project is not the caller's, `conflict` when it
 * already follows a configuration.
 */
export async function createAgentConfig(
  user: User,
  { name, projectId, targets, notes }: CreateAgentConfigFields,
  client?: TransactionClientContract,
): Promise<{ notFound: true } | { conflict: true } | { config: AgentConfig }> {
  return (client ?? db).transaction(async (trx) => {
    // Locked, so two requests cannot both find it without conventions.
    const project = projectId
      ? await Project.query({ client: trx }).where('id', projectId).forUpdate().first()
      : null
    if (projectId && (!project || !assertOwner(project, user))) return { notFound: true as const }
    if (project && project.agentConfigId !== null) return { conflict: true as const }
    const config = await AgentConfig.create(
      {
        userId: user.id,
        name,
        targets,
        notes: cleanNotes(notes) ?? null,
        revision: 1,
      },
      { client: trx },
    )
    if (project) {
      project.agentConfigId = config.id
      await project.save()
    }
    return { config }
  })
}

/**
 * Deletes owned agent conventions: their ready-made rules, rules, roles, workflows and generations
 * go with them; the projects that follow them are left without any. The one code path of `DELETE /agent-configs/:id` and `delete_agent_config`.
 */
export async function deleteAgentConfig(config: AgentConfig, client?: TransactionClientContract) {
  if (client) config.useTransaction(client)
  await config.delete()
}

export type UpdateAgentConfigFields = {
  name?: string
  targets?: Target[]
  notes?: string | null
}

/**
 * Changes owned agent conventions (`PATCH /agent-configs/:id`, `update_agent_config`): omitted
 * fields stay as they are. The revision goes up only when what the files are rendered from
 * changed (targets, notes), for every project that follows them.
 */
export async function updateAgentConfig(
  configId: number,
  user: User,
  input: UpdateAgentConfigFields,
  client?: TransactionClientContract,
): Promise<{ notFound: true } | { config: AgentConfig }> {
  const notes = cleanNotes(input.notes)

  return (client ?? db).transaction(async (trx) => {
    const config = await findOwnedAgentConfig(configId, user, trx)
    if (!config) return { notFound: true as const }
    config.useTransaction(trx)

    if (input.name !== undefined) config.name = input.name

    const targets = input.targets ?? config.targets
    const changed =
      JSON.stringify(config.targets) !== JSON.stringify(targets) ||
      (notes !== undefined && notes !== config.notes)
    if (changed) {
      config.targets = targets
      if (notes !== undefined) config.notes = notes
      config.revision += 1
    }
    await config.save()
    return { config }
  })
}

/** A merge carries no tool, so its workflows name none. */
function mergedWorkflow(row: AgentConfigWorkflow): Workflow {
  const workflow = row.toWorkflow()
  return { ...workflow, graph: withoutTools(workflow.graph) as WorkflowGraph }
}

/**
 * The caller's configurations named by `sourceIds`, in that order, as `mergeSources` reads them;
 * null when one is missing or not the caller's. Roles are read only while `agent-roles` is on,
 * teams only while `agent-teams` is too, workflows only while `agent-workflows` is.
 */
export async function mergeSourcesOf(
  user: User,
  sourceIds: number[],
  client?: TransactionClientContract,
): Promise<MergeSource[] | null> {
  const withRoles = await agentRolesEnabled(user)
  const withTeams = await agentTeamsEnabled(user)
  const withWorkflows = await agentWorkflowsEnabled(user)
  const rows = await AgentConfig.query({ client })
    .whereIn('id', sourceIds)
    .preload('readyRules', (query) => query.orderBy('id', 'asc'))
    .preload('rules', (query) => query.orderBy('position', 'asc').orderBy('id', 'asc'))
    .preload('roles', (query) => query.orderBy('id', 'asc'))
    .preload('teams', (query) => query.orderBy('id', 'asc'))
    .preload('workflows', (query) => query.orderBy('id', 'asc'))
    .preload('skills', (query) => query.orderBy('id', 'asc'))
  const sources = sourceIds.flatMap((id) => rows.filter((row) => row.id === id))
  if (sources.length < sourceIds.length || !sources.every((row) => assertOwner(row, user)))
    return null
  return sources.map((source) => ({
    id: source.id,
    targets: source.targets,
    notes: source.notes,
    readyRules: source.readyRules,
    rules: source.rules,
    roles: withRoles ? source.roles.map((role) => role.toRole()) : [],
    teams: withTeams ? source.teams.map((team) => team.toTeam(source.roles)) : [],
    head: (withTeams && source.roles.find((role) => role.id === source.headRoleId)?.slug) || null,
    workflows: withWorkflows ? source.workflows.map(mergedWorkflow) : [],
    skillIds: source.skills.map((row) => row.skillId),
  }))
}

/**
 * A new configuration made from several of the owner's, which stay as they are
 * (`POST /agent-configs/merge`, `merge_agent_configs`): outside any project, without a
 * generation. Nothing is created while a conflict has no choice or a limit is passed.
 */
export async function mergeAgentConfigs(
  user: User,
  input: { name: string; sourceIds: number[]; choices?: MergeChoices },
  client?: TransactionClientContract,
): Promise<
  | { notFound: true }
  | Exclude<MergeOutcome, { merged: unknown }>
  | { config: AgentConfig; changedTeams: string[] }
> {
  return (client ?? db).transaction(async (trx) => {
    const sources = await mergeSourcesOf(user, input.sourceIds, trx)
    if (!sources) return { notFound: true as const }
    const outcome = mergeSources(sources, input.choices)
    if (!('merged' in outcome)) return outcome
    const { merged } = outcome

    const config = await AgentConfig.create(
      {
        userId: user.id,
        name: input.name,
        targets: merged.targets,
        notes: merged.notes,
        revision: 1,
      },
      { client: trx },
    )
    const agentConfigId = config.id
    await AgentConfigReadyRule.createMany(
      merged.readyRules.map((rule) => ({ ...rule, agentConfigId })),
      { client: trx },
    )
    await AgentConfigRule.createMany(
      merged.rules.map(({ section, text, source }, position) => ({
        agentConfigId,
        section,
        text,
        source,
        position,
      })),
      { client: trx },
    )
    await AgentConfigRole.createMany(
      merged.roles.map((role) => ({ ...role, agentConfigId })),
      { client: trx },
    )
    await insertTeams(config, merged.teams, merged.head, trx)
    await AgentConfigWorkflow.createMany(
      merged.workflows.map((workflow) => ({ ...workflow, agentConfigId })),
      { client: trx },
    )
    await AgentConfigSkill.createMany(
      merged.skillIds.map((skillId) => ({ skillId, agentConfigId })),
      { client: trx },
    )
    return { config, changedTeams: merged.changedTeams }
  })
}
