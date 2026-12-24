import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  type Role,
  type Team,
  teamSchema,
  templateWorkflow,
  WORKFLOW_LIMITS,
  WORKFLOW_TEMPLATES,
  type WorkflowGraph,
} from '@coreloom-uml/catalog'
import { WORKFLOW_TEMPLATES_MAX } from '#app/agent-configs/constants/agent-config'
import AgentConfigWorkflow from '#app/agent-configs/models/agent-config-workflow'
import WorkflowTemplate from '#app/agent-configs/models/workflow-template'
import { rolesOf } from '#app/agent-configs/services/agent-roles'
import { teamsOf } from '#app/agent-configs/services/agent-teams'
import {
  checkWorkflow,
  type WorkflowFields,
  withoutTools,
} from '#app/agent-configs/services/agent-workflows'
import { findOwnedAgentConfig } from '#app/agent-configs/services/owned-agent-config'
import { unusedName } from '#app/agent-configs/services/slugs'
import { agentTeamsEnabled } from '#app/agent-configs/services/teams-flag'
import { assertOwner } from '#app/shared/authorization/assert-owner'
import User from '#app/users/models/user'

/*
 * The writes of an account's workflow templates. A template is a whole copy, both ways: what it
 * was made from and what is made from it never change with it.
 */

type Refusal = { error: { message: string; problems?: string[] } }
export type TemplateOutcome =
  | { notFound: true }
  | { refused: Refusal }
  | { template: WorkflowTemplate }

type TemplateFields = Omit<WorkflowFields, 'slug'>
/** A whole template: its agents are the caller's to check (`checkRole`, `organisationProblem`). */
type Source = { fields: TemplateFields; roles: Role[]; teams: Team[] }
/**
 * What a template is made from: a workflow of the caller's, another template, a drawing, or a
 * whole template (one of an export file).
 */
export type TemplateSource =
  | { workflowId: number }
  | { builtin: string }
  | { templateId: number }
  | TemplateFields
  | Source

/** A template has no slug: the workflow made from it gets one. */
const SLUG = 'template'

const refused = (message: string) => ({ refused: { error: { message } } })

export function templatesOf(user: User, client?: TransactionClientContract) {
  return WorkflowTemplate.query({ client }).where('userId', user.id).orderBy('id', 'desc')
}

export async function findOwnedTemplate(
  id: number,
  user: User,
  client?: TransactionClientContract,
): Promise<WorkflowTemplate | null> {
  const query = WorkflowTemplate.query({ client }).where('id', id)
  if (client) query.forUpdate()
  const template = await query.first()
  return template && assertOwner(template, user) ? template : null
}

/**
 * The teams the steps name, and the roles the steps name or those teams are made of, each naming no
 * tool when it listed some.
 */
function named(graph: WorkflowGraph, from: { roles: readonly Role[]; teams: readonly Team[] }) {
  const steps = graph.nodes.filter((node) => node.kind === 'step')
  const teams = from.teams.filter((team) => steps.some((step) => step.team === team.slug))
  const agents = new Set([
    ...steps.map((step) => step.role),
    ...teams.flatMap((team) => [team.lead, ...team.members]),
  ])
  const roles = from.roles
    .filter((role) => agents.has(role.slug))
    .map((role) => ({ ...role, tools: role.tools === null ? null : [] }))
  return { roles, teams }
}

async function readSource(
  from: TemplateSource,
  user: User,
  trx: TransactionClientContract,
): Promise<Source | { notFound: true } | { refused: Refusal }> {
  if ('fields' in from) return from
  if ('builtin' in from) {
    const builtin = WORKFLOW_TEMPLATES.find((item) => item.slug === from.builtin)
    if (!builtin) return refused(`Unknown template: ${from.builtin}`)
    const { workflow, roles } = templateWorkflow(builtin, [])
    return { fields: workflow, roles, teams: [] }
  }
  if ('templateId' in from) {
    const template = await findOwnedTemplate(from.templateId, user, trx)
    if (!template) return { notFound: true }
    const { name, description, graph, roles, teams } = template
    return { fields: { name, description, graph }, roles, teams }
  }
  if ('workflowId' in from) {
    const workflow = await AgentConfigWorkflow.find(from.workflowId, { client: trx })
    const config = workflow && (await findOwnedAgentConfig(workflow.agentConfigId, user, trx))
    if (!config) return { notFound: true }
    const roles = (await rolesOf(config, trx)).map((role) => role.toRole())
    const teams = (await agentTeamsEnabled(user)) ? await teamsOf(config, trx) : []
    return {
      fields: workflow.toWorkflow(),
      roles,
      // An incomplete team cannot be given back.
      teams: teams.flatMap(({ team }) => teamSchema.safeParse(team).data ?? []),
    }
  }
  return { fields: from, roles: [], teams: [] }
}

/**
 * Adds a template to the account (`POST /workflow-templates`, and the import of an export file, in
 * a savepoint of its transaction, `client`). A name the account has already gets a number.
 */
export function createTemplate(
  user: User,
  from: TemplateSource,
  client?: TransactionClientContract,
): Promise<TemplateOutcome> {
  return (client ?? db).transaction(async (trx) => {
    // Locked so that two requests at once never pass the limit together.
    await User.query({ client: trx }).where('id', user.id).forUpdate().firstOrFail()
    const own = await templatesOf(user, trx).select('name')
    if (own.length >= WORKFLOW_TEMPLATES_MAX) {
      return refused(`An account holds at most ${WORKFLOW_TEMPLATES_MAX} workflow templates.`)
    }
    const source = await readSource(from, user, trx)
    if (!('fields' in source)) return source

    const { name, description, graph } = source.fields
    const checked = checkWorkflow({ slug: SLUG, name, description, graph: withoutTools(graph) })
    if ('refused' in checked) return checked
    const { workflow } = checked
    const template = await WorkflowTemplate.create(
      {
        userId: user.id,
        name: unusedName(
          workflow.name,
          ' ',
          own.map((item) => item.name),
          WORKFLOW_LIMITS.name,
        ),
        description: workflow.description,
        graph: workflow.graph,
        ...named(workflow.graph, source),
      },
      { client: trx },
    )
    return { template }
  })
}

/** Changes a template: omitted fields keep their value, the roles and teams no step needs any more
 * are dropped. */
export function updateTemplate(
  templateId: number,
  user: User,
  fields: Partial<TemplateFields>,
): Promise<TemplateOutcome> {
  return db.transaction(async (trx) => {
    const template = await findOwnedTemplate(templateId, user, trx)
    if (!template) return { notFound: true }
    const { name, description, graph } = template
    const next = { slug: SLUG, name, description, graph, ...fields }
    const checked = checkWorkflow({ ...next, graph: withoutTools(next.graph) })
    if ('refused' in checked) return checked
    const { slug: _slug, ...kept } = checked.workflow
    await template
      .useTransaction(trx)
      .merge({ ...kept, ...named(kept.graph, template) })
      .save()
    return { template }
  })
}

/** Deletes a template; false when it is not the caller's. */
export async function removeTemplate(templateId: number, user: User): Promise<boolean> {
  const template = await findOwnedTemplate(templateId, user)
  if (!template) return false
  await template.delete()
  return true
}
