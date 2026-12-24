import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { draftTeamSchema, organisationProblem, teamSchema } from '@coreloom-uml/catalog'
import { DateTime } from 'luxon'
import AgentConfig from '#app/agent-configs/models/agent-config'
import { cleanNotes } from '#app/agent-configs/services/agent-config-writes'
import { checkRole, createRole, roleFromFields } from '#app/agent-configs/services/agent-roles'
import { addRule, replaceReadyRules } from '#app/agent-configs/services/agent-rules'
import { replaceAgentSkills } from '#app/agent-configs/services/agent-skills'
import { insertTeams } from '#app/agent-configs/services/agent-teams'
import { createWorkflow, withoutTools } from '#app/agent-configs/services/agent-workflows'
import { agentRolesEnabled } from '#app/agent-configs/services/roles-flag'
import { agentTeamsEnabled } from '#app/agent-configs/services/teams-flag'
import { createTemplate } from '#app/agent-configs/services/workflow-templates'
import { agentWorkflowsEnabled } from '#app/agent-configs/services/workflows-flag'
import { ArchitectureVisibility } from '#app/architectures/constants/visibility'
import Architecture from '#app/architectures/models/architecture'
import { codeMapsEnabled } from '#app/code-maps/services/code-maps-flag'
import { duplicateLink, insertDiagramLinks } from '#app/code-maps/services/diagram-code-links'
import type Decision from '#app/decisions/models/decision'
import { createDecision, updateDecision } from '#app/decisions/services/decision-writes'
import { checkDiagramValue } from '#app/diagrams/services/diagram-content'
import Milestone from '#app/milestones/models/milestone'
import { codeLinksEnabled, insertElementLinks } from '#app/model/services/element-code-links'
import { modelEnabled } from '#app/model/services/model-flag'
import { indexViews } from '#app/model/services/view-index'
import type Project from '#app/projects/models/project'
import { createProject } from '#app/projects/services/project-writes'
import {
  REQUIREMENT_LINK_LIMITS,
  RequirementLinkState,
} from '#app/requirement-verdicts/constants/requirement-code-links'
import { insertDecidedLinks } from '#app/requirement-verdicts/services/requirement-code-links'
import { requirementVerdictsEnabled } from '#app/requirement-verdicts/services/requirement-verdicts-flag'
import { designRecordsEnabled } from '#app/requirements/services/design-records-flag'
import { createRequirements } from '#app/requirements/services/requirement-writes'
import CatalogSkill from '#app/skills/models/catalog-skill'
import { INSTALLABLE_SQL } from '#app/skills/services/skills-query'
import {
  codeLinksProblem,
  importModel,
  type ModelBundle,
  modelOf,
  modelRows,
} from '#app/transfers/services/model-bundle'
import type {
  AgentConfigBundle,
  ArchitectureBundle,
  Bundle,
  ProjectBundle,
  WorkflowTemplateBundle,
} from '#app/transfers/validators/transfers-input'
import type User from '#app/users/models/user'

/** Why a file is not imported: the message of the 422. Nothing of the file is kept. */
export class ImportRefusal extends Error {}

function refuse(message: string): never {
  throw new ImportRefusal(message)
}

export type ImportResult = {
  projects: number
  architectures: number
  agentConfigs: number
  workflowTemplates: number
  /** What the file held and this account or instance cannot take. */
  skipped: {
    /** Skills this instance serves no approved copy of. */
    skills: string[]
    /** Requirements and decisions, while `design-records` is off for the caller. */
    designRecords: number
    /** Roles, while `agent-roles` is off for the caller. */
    roles: number
    /** Teams, while `agent-teams` or `agent-roles` is off for the caller. */
    teams: number
    /** Workflows, while `agent-workflows` is off for the caller. */
    workflows: number
    /** Workflow templates of the account, while `agent-workflows` is off for the caller. */
    workflowTemplates: number
    /** Elements and relations of architecture models, while `architecture-model` is off. */
    model: number
    /**
     * Links to code: of views while `code-maps` is off, of model elements and of requirements
     * while the flags of their own routes are.
     */
    codeLinks: number
  }
}

type Run = {
  user: User
  trx: TransactionClientContract
  flags: {
    records: boolean
    roles: boolean
    teams: boolean
    workflows: boolean
    model: boolean
    viewLinks: boolean
    modelLinks: boolean
    requirementLinks: boolean
  }
  /** The new id of each view, by its reference in the file. */
  diagrams: Map<number, number>
  /** The new id of each of the file's agent conventions, by its reference. */
  agentConfigs: Map<number, number>
  result: ImportResult
}

const codeLinkCount = (items: readonly { codeLinks?: readonly unknown[] }[]) =>
  items.reduce((total, { codeLinks }) => total + (codeLinks?.length ?? 0), 0)

/** The checked content of a view of the file, or a refusal naming it. */
function checkedContent(content: unknown, title: string) {
  if (content === null) return null
  const checked = checkDiagramValue(content)
  if (!checked.diagram) {
    refuse(`The view "${title}" is not valid: ${checked.problems[0]?.text ?? 'unreadable'}`)
  }
  return checked.diagram
}

/**
 * The model a milestone of the file kept, as the milestone stores it: refused when it does not
 * hold together, left out (and counted) while `architecture-model` is off for the caller.
 */
function keptModel(run: Run, bundle: ModelBundle | undefined, name: string) {
  if (!bundle) return null
  const model = modelOf(bundle)
  if (typeof model === 'string') refuse(`The milestone "${name}": ${model}`)
  if (run.flags.model) return model
  run.result.skipped.model += modelRows(bundle)
  return null
}

/** The links to code of the file's views, on the views just `created` from them, in order. */
async function importViewLinks(
  run: Run,
  views: ArchitectureBundle['diagrams'],
  created: readonly { id: number }[],
) {
  for (const { title, codeLinks = [] } of views) {
    const twice = duplicateLink(codeLinks)
    if (twice) refuse(`The view "${title}": ${twice.elementId} has the same code link twice.`)
  }
  if (!run.flags.viewLinks) {
    run.result.skipped.codeLinks += codeLinkCount(views)
    return
  }
  const links = views.flatMap(({ codeLinks = [] }, index) =>
    codeLinks.map((link) => ({ ...link, diagramId: created[index].id })),
  )
  await insertDiagramLinks(links, run.trx)
}

/**
 * A new private architecture, with no access code, holding the file's views and milestones. `linked`
 * (one that came linked, into a project whose model was imported): its views are linked to the
 * model and indexed, nothing written to the model.
 */
async function importArchitecture(
  run: Run,
  projectId: number | null,
  bundle: ArchitectureBundle,
  linked = false,
) {
  if (bundle.diagrams.length === 0) refuse(`The architecture "${bundle.title}" has no view.`)
  const architecture = await Architecture.create(
    {
      userId: run.user.id,
      projectId,
      title: bundle.title,
      description: bundle.description,
      visibility: ArchitectureVisibility.Private,
      modelLinkedAt: linked ? DateTime.now() : null,
    },
    { client: run.trx },
  )
  const created = await architecture.related('diagrams').createMany(
    bundle.diagrams.map((diagram, position) => {
      const content = checkedContent(diagram.content, diagram.title)
      // Like a content save: the content's own kind is the view's kind.
      return {
        title: diagram.title,
        kind: content?.kind ?? diagram.kind,
        format: diagram.format,
        content,
        position,
      }
    }),
  )
  const own = new Map<number, number>()
  for (const [index, diagram] of bundle.diagrams.entries()) {
    if (diagram.ref === null) continue
    own.set(diagram.ref, created[index].id)
    run.diagrams.set(diagram.ref, created[index].id)
  }
  if (linked) await indexViews(projectId, created, run.trx)
  await importViewLinks(run, bundle.diagrams, created)

  for (const milestone of bundle.milestones) {
    const createdAt = DateTime.fromISO(milestone.createdAt)
    await Milestone.create(
      {
        architectureId: architecture.id,
        userId: run.user.id,
        name: milestone.name,
        diagrams: milestone.diagrams.map((kept, position) => {
          const content = checkedContent(kept.content, kept.title)
          return {
            // A view deleted since has no row: a negative id matches none, so a restore creates it.
            diagramId: (kept.ref !== null && own.get(kept.ref)) || -(position + 1),
            title: kept.title,
            kind: content?.kind ?? kept.kind,
            format: kept.format,
            content,
            position,
          }
        }),
        diagramCount: milestone.diagrams.length,
        model: keptModel(run, milestone.model, milestone.name),
        ...(createdAt.isValid ? { createdAt } : {}),
      },
      { client: run.trx },
    )
  }
  run.result.architectures += 1
}

/**
 * New agent conventions holding what the file's hold, each part through the service of its route,
 * which checks it against this instance's catalog. No generation comes with them.
 */
async function importAgentConfig(run: Run, bundle: AgentConfigBundle): Promise<number> {
  const { user, trx } = run
  const config = await AgentConfig.create(
    {
      userId: user.id,
      name: bundle.name,
      targets: bundle.targets,
      notes: cleanNotes(bundle.notes) ?? null,
      revision: 1,
    },
    { client: trx },
  )
  const refused = <Outcome extends object>(outcome: Outcome) => {
    if (!('refused' in outcome)) return outcome
    const { message, problems } = (
      outcome.refused as { error: { message: string; problems?: string[] } }
    ).error
    return refuse(`${bundle.name}: ${[message, ...(problems ?? []).slice(0, 1)].join(': ')}`)
  }

  for (const slot of new Set(bundle.readyRules.map((rule) => rule.slot))) {
    const held = bundle.readyRules
      .filter((rule) => rule.slot === slot)
      .map(({ rule, value }) => ({ rule, value }))
    refused(await replaceReadyRules(config.id, user, slot, () => held, trx))
  }
  for (const rule of bundle.rules) refused(await addRule(config.id, user, rule, trx))

  if (run.flags.roles) {
    for (const role of bundle.roles) {
      // A role of the file carries its `source` (the preset it was copied from): kept as it is.
      // Tools do not travel: a role that listed some lists none, rather than all of them.
      const tools = role.tools === undefined || role.tools === null ? null : []
      const outcome = refused(await createRole(config.id, user, { ...role, tools }, trx))
      if ('conflict' in outcome) refuse(`${bundle.name}: two roles have the slug "${role.slug}".`)
    }
  } else {
    run.result.skipped.roles += bundle.roles.length
  }

  const teams = bundle.teams ?? []
  const head = bundle.head ?? null
  const slugs = bundle.roles.map((role) => role.slug)
  const problem =
    teams.map((team) => draftTeamSchema.safeParse(team).error?.issues[0]?.message).find(Boolean) ??
    organisationProblem({ teams, head }, slugs)
  if (problem) refuse(`${bundle.name}: ${problem}`)
  if (run.flags.teams) await insertTeams(config, teams, head, trx)
  else run.result.skipped.teams += teams.length

  const workflows = bundle.workflows ?? []
  if (run.flags.workflows) {
    for (const workflow of workflows) {
      const fields = { ...workflow, graph: withoutTools(workflow.graph) }
      const outcome = refused(await createWorkflow(config.id, user, fields, trx))
      if ('conflict' in outcome) {
        refuse(`${bundle.name}: two workflows have the slug "${workflow.slug}".`)
      }
    }
  } else {
    run.result.skipped.workflows += workflows.length
  }

  const served = bundle.skills.length
    ? await CatalogSkill.query({ client: trx })
        .whereIn('slug', bundle.skills)
        .whereRaw(INSTALLABLE_SQL)
    : []
  const skills = served.map((skill) => skill.slug)
  run.result.skipped.skills.push(...bundle.skills.filter((slug) => !skills.includes(slug)))
  if (skills.length) refused(await replaceAgentSkills(config.id, user, () => skills, trx))

  run.result.agentConfigs += 1
  return config.id
}

/**
 * The file's workflow templates as new ones of the account, each checked whole with the catalog:
 * its roles, its teams among them, then its graph (`createTemplate`).
 */
async function importTemplates(run: Run, templates: readonly WorkflowTemplateBundle[]) {
  if (!run.flags.workflows) {
    run.result.skipped.workflowTemplates += templates.length
    return
  }
  for (const { roles: fileRoles, teams, ...fields } of templates) {
    const refused = (message: string, [problem]: readonly string[] = []) =>
      refuse(`The workflow template "${fields.name}": ${message}${problem ? `: ${problem}` : ''}`)
    const roles = fileRoles.map((role) => {
      const checked = checkRole(roleFromFields(role))
      if (!('refused' in checked)) return checked.role
      const { message, problems } = checked.refused.error
      return refused(message, problems)
    })
    const slugs = roles.map((role) => role.slug)
    if (new Set(slugs).size < slugs.length) refused('two roles have the same slug.')
    const problem =
      teams.map((team) => teamSchema.safeParse(team).error?.issues[0]?.message).find(Boolean) ??
      organisationProblem({ teams, head: null }, slugs)
    if (problem) refused(problem)
    if (!run.flags.teams) run.result.skipped.teams += teams.length

    const source = { fields, roles, teams: run.flags.teams ? teams : [] }
    const outcome = await createTemplate(run.user, source, run.trx)
    if ('refused' in outcome) {
      refused(outcome.refused.error.message, outcome.refused.error.problems)
    }
    run.result.workflowTemplates += 1
  }
}

/** The requirements and decisions of the file, their links pointed at the new rows. */
async function importDesignRecords(
  run: Run,
  project: Project,
  bundle: ProjectBundle,
  elements: Map<number, number> | null,
) {
  const { trx } = run
  const created = await createRequirements(project, bundle.requirements, trx)
  if (created === 'full') refuse(`${bundle.name}: too many requirements.`)
  const requirements = new Map(
    bundle.requirements.map(({ ref }, index) => [ref, created[index].id] as const),
  )
  if (run.flags.requirementLinks) {
    const links = bundle.requirements.map(({ codeLinks = [] }, index) => ({
      requirement: created[index],
      codeLinks,
    }))
    await insertDecidedLinks(links, trx)
  }

  const resolve = (ids: Map<number, number>, ref: number, title: string) =>
    ids.get(ref) ??
    refuse(`${bundle.name}: the decision "${title}" names something not in the file.`)
  const decisions = new Map<number, Decision>()
  for (const item of bundle.decisions) {
    const created = await createDecision(
      project,
      {
        title: item.title,
        context: item.context,
        options: item.options,
        chosen: item.chosen,
        consequences: item.consequences,
        status: item.status,
        origin: item.origin,
        requirementIds: item.requirementRefs.map((ref) => resolve(requirements, ref, item.title)),
        diagramIds: item.diagramRefs.map((ref) => resolve(run.diagrams, ref, item.title)),
        parts: item.parts.map(({ diagramRef, type, label }) => ({
          diagramId: resolve(run.diagrams, diagramRef, item.title),
          type,
          label,
        })),
        // The elements it names, by the `ref` of the model imported with it (none left out).
        ...(elements && item.elementRefs
          ? { elements: item.elementRefs.map((ref) => resolve(elements, ref, item.title)) }
          : {}),
      },
      trx,
    )
    if (created === 'full') refuse(`${bundle.name}: too many decisions.`)
    if ('refused' in created) refuse(`${bundle.name}: ${created.refused.error.message}`)
    decisions.set(item.ref, created)
  }

  // Once every decision exists: the ones that name another.
  for (const item of bundle.decisions) {
    const decision = decisions.get(item.ref)
    if (!decision) continue
    if (item.supersededByRef !== null) {
      const other = decisions.get(item.supersededByRef)
      const updated = other && (await updateDecision(decision, { supersededById: other.id }, trx))
      if (!updated || 'refused' in updated) {
        refuse(`${bundle.name}: the decision "${item.title}" names a replacement not in the file.`)
      }
    }
    // A reference only, which the service keeps to a decision still standing: dropped otherwise.
    const replaced = item.supersedesRef === null ? undefined : decisions.get(item.supersedesRef)
    if (replaced) {
      const updated = await updateDecision(decision, { supersedesId: replaced.id }, trx)
      if ('refused' in updated) decision.supersedesId = null
    }
  }
}

/** The conventions a project of the file follows: by reference, or its own in an older file. */
async function followedConfig(run: Run, { name, agentConfig, agentConfigRef }: ProjectBundle) {
  const ref = agentConfigRef ?? null
  if (ref === null) return agentConfig ? importAgentConfig(run, agentConfig) : null
  if (agentConfig) refuse(`${name}: its agent conventions come twice.`)
  return run.agentConfigs.get(ref) ?? refuse(`${name}: its agent conventions are not in the file.`)
}

/**
 * A model or code links that do not hold together refuse the file, whether they are imported or
 * left out.
 */
function checkProject({ name, model, requirements }: ProjectBundle) {
  if (model) {
    const read = modelOf(model)
    const problem = typeof read === 'string' ? read : codeLinksProblem(model)
    if (problem) refuse(`${name}: ${problem}`)
  }
  for (const { statement, codeLinks = [] } of requirements) {
    const confirmed = codeLinks.filter((link) => link.state === RequirementLinkState.Confirmed)
    if (confirmed.length > REQUIREMENT_LINK_LIMITS.perRequirement) {
      refuse(`${name}: too many confirmed code links on the requirement "${statement}".`)
    }
  }
}

/** The links to code of the file's model, on the new `elements` by their `ref`. */
async function importModelLinks(
  run: Run,
  project: Project,
  model: ModelBundle,
  elements: ReadonlyMap<number, number>,
) {
  const links = model.elements.flatMap(({ ref, codeLinks = [] }) => {
    const owner = elements.get(ref)
    return owner === undefined ? [] : codeLinks.map((pattern) => ({ owner, pattern }))
  })
  await insertElementLinks(project, links, run.trx)
}

async function importProject(run: Run, bundle: ProjectBundle) {
  checkProject(bundle)
  const project = await createProject(run.user, bundle, run.trx)
  // The model first, so the views that came linked are linked to it.
  let elements: Map<number, number> | null = null
  if (run.flags.model && bundle.model) {
    const created = await importModel(project, bundle.model, run.trx)
    if (typeof created === 'string') refuse(`${bundle.name}: ${created}`)
    elements = created
    if (run.flags.modelLinks) await importModelLinks(run, project, bundle.model, elements)
  } else {
    run.result.skipped.model += modelRows(bundle.model)
  }
  if (!run.flags.modelLinks) {
    run.result.skipped.codeLinks += codeLinkCount(bundle.model?.elements ?? [])
  }
  for (const architecture of bundle.architectures) {
    const linked = run.flags.model && architecture.modelLinked === true
    await importArchitecture(run, project.id, architecture, linked)
  }
  project.agentConfigId = await followedConfig(run, bundle)
  await project.save()
  if (run.flags.records) await importDesignRecords(run, project, bundle, elements)
  else run.result.skipped.designRecords += bundle.requirements.length + bundle.decisions.length
  if (!run.flags.requirementLinks) {
    run.result.skipped.codeLinks += codeLinkCount(bundle.requirements)
  }
  run.result.projects += 1
}

/**
 * Creates everything a checked export file holds as new work of `user`, in one transaction: it
 * never changes or replaces what the account already has, and a file refused (`ImportRefusal`)
 * leaves nothing behind. Architectures arrive private, with no share link and no access code.
 */
export async function importBundle(user: User, bundle: Bundle): Promise<ImportResult> {
  const flags = {
    records: await designRecordsEnabled(user),
    roles: await agentRolesEnabled(user),
    teams: await agentTeamsEnabled(user),
    workflows: await agentWorkflowsEnabled(user),
    model: await modelEnabled(user),
    viewLinks: await codeMapsEnabled(user),
    modelLinks: await codeLinksEnabled(user),
    requirementLinks: await requirementVerdictsEnabled(user),
  }
  return db.transaction(async (trx) => {
    const run: Run = {
      user,
      trx,
      flags,
      diagrams: new Map(),
      agentConfigs: new Map(),
      result: {
        projects: 0,
        architectures: 0,
        agentConfigs: 0,
        workflowTemplates: 0,
        skipped: {
          skills: [],
          designRecords: 0,
          roles: 0,
          teams: 0,
          workflows: 0,
          workflowTemplates: 0,
          model: 0,
          codeLinks: 0,
        },
      },
    }
    // The conventions first: the projects that follow them name them.
    for (const { ref, ...config } of bundle.agentConfigs) {
      if (ref !== undefined && run.agentConfigs.has(ref))
        refuse(`${config.name}: two agent conventions have the same ref.`)
      const id = await importAgentConfig(run, config)
      if (ref !== undefined) run.agentConfigs.set(ref, id)
    }
    for (const project of bundle.projects) await importProject(run, project)
    for (const architecture of bundle.architectures)
      await importArchitecture(run, null, architecture)
    await importTemplates(run, bundle.workflowTemplates ?? [])
    run.result.skipped.skills = [...new Set(run.result.skipped.skills)]
    return run.result
  })
}
