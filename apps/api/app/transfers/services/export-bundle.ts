import AgentConfig from '#app/agent-configs/models/agent-config'
import { agentRolesEnabled } from '#app/agent-configs/services/roles-flag'
import { agentTeamsEnabled } from '#app/agent-configs/services/teams-flag'
import { agentWorkflowsEnabled } from '#app/agent-configs/services/workflows-flag'
import Architecture from '#app/architectures/models/architecture'
import Decision from '#app/decisions/models/decision'
import { withLinks } from '#app/decisions/services/decision-writes'
import Milestone from '#app/milestones/models/milestone'
import { hydrateStoredViews, viewsLinked } from '#app/model/services/linked-views'
import { modelEnabled } from '#app/model/services/model-flag'
import Project from '#app/projects/models/project'
import Requirement from '#app/requirements/models/requirement'
import { designRecordsEnabled } from '#app/requirements/services/design-records-flag'
import { TRANSFER_FORMAT, TRANSFER_VERSION } from '#app/transfers/constants/transfer'
import { bundleOfModel, exportModel } from '#app/transfers/services/model-bundle'
import type {
  AgentConfigBundle,
  ArchitectureBundle,
  Bundle,
  ProjectBundle,
} from '#app/transfers/validators/transfers-input'
import type User from '#app/users/models/user'

export type ExportSelection = {
  projectIds?: number[]
  architectureIds?: number[]
  agentConfigIds?: number[]
}

/** `withModel`: `architecture-model` is on for the caller, so a milestone's kept model comes. */
async function architectureBundle(
  architecture: Architecture,
  withModel: boolean,
): Promise<ArchitectureBundle> {
  const diagrams = await architecture.related('diagrams').query().orderBy('position', 'asc')
  const milestones = await Milestone.query()
    .where('architectureId', architecture.id)
    .orderBy('id', 'asc')
  // A linked view as it reads (hydrated), so the file reads the same where the model is off.
  const linked = await viewsLinked(architecture)
  const contents = linked ? await hydrateStoredViews(diagrams) : null
  return {
    title: architecture.title,
    description: architecture.description,
    ...(linked ? { modelLinked: true } : {}),
    diagrams: diagrams.map(({ id, title, kind, format, content }) => ({
      ref: id,
      title,
      kind,
      format,
      content: contents ? (contents.get(id) ?? null) : content,
    })),
    milestones: milestones.map((milestone) => ({
      name: milestone.name,
      createdAt: milestone.createdAt.toUTC().toISO() ?? '',
      diagrams: milestone.diagrams.map(({ diagramId, title, kind, format, content }) => ({
        ref: diagramId > 0 ? diagramId : null,
        title,
        kind,
        format,
        content,
      })),
      ...(withModel && milestone.model ? { model: bundleOfModel(milestone.model) } : {}),
    })),
  }
}

/** What the caller's flags let out. */
type Flags = {
  records: boolean
  roles: boolean
  teams: boolean
  workflows: boolean
  model: boolean
}

async function agentConfigBundle(config: AgentConfig, flags: Flags) {
  await config.load((loader) =>
    loader
      .load('readyRules', (query) => query.orderBy('id', 'asc'))
      .load('rules', (query) => query.orderBy('position', 'asc').orderBy('id', 'asc'))
      .load('roles', (query) => query.orderBy('id', 'asc'))
      .load('teams', (query) => query.orderBy('id', 'asc'))
      .load('headRole')
      .load('workflows', (query) => query.orderBy('id', 'asc'))
      .load('skills', (query) => query.orderBy('id', 'asc').preload('skill')),
  )
  return {
    name: config.name,
    targets: config.targets,
    notes: config.notes,
    readyRules: config.readyRules.map(({ slot, rule, value }) => ({ slot, rule, value })),
    rules: config.rules.map(({ section, text, source }) => ({ section, text, source })),
    roles: flags.roles ? config.roles.map((role) => role.toRole()) : [],
    ...(flags.teams
      ? {
          teams: config.teams.map((team) => team.toTeam(config.roles)),
          head: config.headRole?.slug ?? null,
        }
      : {}),
    ...(flags.workflows
      ? { workflows: config.workflows.map((workflow) => workflow.toWorkflow()) }
      : {}),
    skills: config.skills.map((row) => row.skill.slug),
  } satisfies AgentConfigBundle
}

async function projectBundle(project: Project, flags: Flags): Promise<ProjectBundle> {
  const architectures = await Architecture.query().where('projectId', project.id).orderBy('id')
  const config = await AgentConfig.query().where('projectId', project.id).first()
  const requirements = flags.records
    ? await Requirement.query().where('projectId', project.id).orderBy('id')
    : []
  const decisions = flags.records
    ? await withLinks(Decision.query().where('projectId', project.id)).orderBy('id')
    : []
  const model = flags.model ? await exportModel(project.id) : undefined
  return {
    name: project.name,
    description: project.description,
    architectures: await Promise.all(
      architectures.map((architecture) => architectureBundle(architecture, flags.model)),
    ),
    agentConfig: config ? await agentConfigBundle(config, flags) : null,
    requirements: requirements.map(({ id, category, priority, statement, measure }) => ({
      ref: id,
      category,
      priority,
      statement,
      measure,
    })),
    decisions: decisions.map((decision) => ({
      ref: decision.id,
      title: decision.title,
      context: decision.context,
      options: decision.options,
      chosen: decision.chosen,
      consequences: decision.consequences,
      status: decision.status,
      origin: decision.origin,
      supersededByRef: decision.supersededById,
      supersedesRef: decision.supersedesId,
      requirementRefs: decision.requirements.map((requirement) => requirement.id),
      diagramRefs: decision.diagrams.map((diagram) => diagram.id),
      parts: decision.parts.map(({ diagramId, type, label }) => ({
        diagramRef: diagramId,
        type,
        label,
      })),
      // By the `ref` of the file's model, which only comes with the model.
      ...(model ? { elementRefs: decision.elements.map((element) => element.id) } : {}),
    })),
    ...(model ? { model } : {}),
  }
}

/**
 * The export file of what `selection` names among the caller's work (everything when it names
 * nothing). A project comes whole; an architecture or agent conventions named by id come by
 * themselves unless their project already comes. Requirements, decisions, roles, teams and workflows
 * are left out while their flag is off for the caller, as their routes would answer 404.
 *
 * ponytail: a few queries per project and per architecture; batch them if an export gets slow.
 */
export async function exportBundle(user: User, selection: ExportSelection): Promise<Bundle> {
  const flags = {
    records: await designRecordsEnabled(user),
    roles: await agentRolesEnabled(user),
    teams: await agentTeamsEnabled(user),
    workflows: await agentWorkflowsEnabled(user),
    model: await modelEnabled(user),
  }
  const projects = await Project.query()
    .where('userId', user.id)
    .if(selection.projectIds, (query) => query.whereIn('id', selection.projectIds ?? []))
    .orderBy('id')
  const exported = projects.map((project) => project.id)

  // Named by id and not already in an exported project, or else all those outside any project.
  const architectures = await Architecture.query()
    .where('userId', user.id)
    .if(
      selection.architectureIds,
      (query) =>
        query
          .whereIn('id', selection.architectureIds ?? [])
          .where((own) => own.whereNull('projectId').orWhereNotIn('projectId', exported)),
      (query) => query.whereNull('projectId'),
    )
    .orderBy('id')
  const configs = await AgentConfig.query()
    .where('userId', user.id)
    .if(
      selection.agentConfigIds,
      (query) =>
        query
          .whereIn('id', selection.agentConfigIds ?? [])
          .where((own) => own.whereNull('projectId').orWhereNotIn('projectId', exported)),
      (query) => query.whereNull('projectId'),
    )
    .orderBy('id')

  return {
    format: TRANSFER_FORMAT,
    version: TRANSFER_VERSION,
    exportedAt: new Date().toISOString(),
    projects: await Promise.all(projects.map((project) => projectBundle(project, flags))),
    architectures: await Promise.all(
      architectures.map((architecture) => architectureBundle(architecture, flags.model)),
    ),
    agentConfigs: await Promise.all(configs.map((config) => agentConfigBundle(config, flags))),
  }
}
