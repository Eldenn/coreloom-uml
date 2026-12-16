import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  MARKER_PREFIX,
  sameWorkflowContent,
  templateWorkflow,
  WORKFLOW_TEMPLATES,
  type Workflow,
  workflowSchema,
} from '@coreloom-uml/catalog'
import { AGENT_ROLES_MAX, AGENT_WORKFLOWS_MAX } from '#app/agent-configs/constants/agent-config'
import type AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigWorkflow from '#app/agent-configs/models/agent-config-workflow'
import { currentInputs, inputsChecks } from '#app/agent-configs/services/agent-context'
import { createRole, rolesOf, TOO_MANY_ROLES } from '#app/agent-configs/services/agent-roles'
import {
  AGENT_CONFIG_NOT_FOUND,
  AGENT_WORKFLOW_NOT_FOUND,
  bumpRevision,
  findOwnedAgentConfig,
} from '#app/agent-configs/services/owned-agent-config'
import { agentRolesEnabled } from '#app/agent-configs/services/roles-flag'
import { PgErrorCode } from '#app/shared/database/pg-error'
import type User from '#app/users/models/user'

/*
 * The writes of the workflow routes: each runs in one transaction with the configuration locked
 * (a savepoint of `client` when given) and checks the whole workflow with the catalog's
 * `workflowSchema`. A problem of the graph (`workflowProblems`) never refuses a save: a half-drawn
 * workflow is kept, and only left out of the files.
 */

type Refusal = { error: { message: string; problems?: string[] } }
type NotFound = typeof AGENT_CONFIG_NOT_FOUND | typeof AGENT_WORKFLOW_NOT_FOUND
export type WorkflowOutcome =
  | { notFound: NotFound }
  | { refused: Refusal }
  /** The slug is another workflow's of the same configuration. */
  | { conflict: true }
  | { config: AgentConfig; workflow: AgentConfigWorkflow }

/** A workflow's fields as the routes take them: the graph is checked whole by `checkWorkflow`. */
export type WorkflowFields = Omit<Workflow, 'graph'> & { graph: unknown }

export const TOO_MANY_WORKFLOWS = {
  error: { message: `A configuration holds at most ${AGENT_WORKFLOWS_MAX} workflows.` },
} as const

/** The texts of a graph that may be empty while it is drawn: never null. */
const DRAFT_TEXTS = new Set([
  'name',
  'trigger',
  'instruction',
  'command',
  'path',
  'question',
  'outcome',
  'text',
])

/** The workflow as the catalog keeps it, or the refusal listing why. */
export function checkWorkflow(
  value: WorkflowFields,
): { workflow: Workflow } | { refused: Refusal } {
  const refused = (problems: string[]) => ({
    refused: { error: { message: 'Invalid workflow', problems } },
  })
  const text = JSON.stringify(value)
  if (text.includes(MARKER_PREFIX)) return refused([`It cannot contain "${MARKER_PREFIX}"`])
  // The body parser turns every empty string into null.
  const restored = JSON.parse(text, (key, item) =>
    item === null && DRAFT_TEXTS.has(key) ? '' : item,
  )
  const parsed = workflowSchema.safeParse(restored)
  if (parsed.success) return { workflow: parsed.data }
  return refused(
    parsed.error.issues.map((issue) =>
      issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message,
    ),
  )
}

export function workflowsOf(config: AgentConfig, client?: TransactionClientContract) {
  return AgentConfigWorkflow.query({ client }).where('agentConfigId', config.id).orderBy('id')
}

/** A slug clash raced past the in-transaction check is a conflict too. */
async function slugSafe(run: () => Promise<WorkflowOutcome>): Promise<WorkflowOutcome> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === PgErrorCode.UniqueViolation) {
      return { conflict: true }
    }
    throw error
  }
}

/**
 * A template's workflow for this configuration: its command checks run the repository's, and its
 * steps name the roles the configuration holds, once those of the template are added `withRoles`.
 */
async function workflowFromTemplate(
  config: AgentConfig,
  user: User,
  { template: slug, withRoles = false }: { template: string; withRoles?: boolean },
  trx: TransactionClientContract,
): Promise<{ workflow: Workflow } | { refused: Refusal }> {
  const refused = (message: string) => ({ refused: { error: { message } } })
  const template = WORKFLOW_TEMPLATES.find((item) => item.slug === slug)
  if (!template) return refused(`Unknown template: ${slug}`)
  const { workflow, roles } = templateWorkflow(template, inputsChecks(await currentInputs(config)))

  const held = new Set((await rolesOf(config, trx)).map((role) => role.slug))
  if (withRoles) {
    if (!(await agentRolesEnabled(user))) return refused('Roles are not available')
    const added = roles.filter((role) => !held.has(role.slug))
    if (held.size + added.length > AGENT_ROLES_MAX) return { refused: TOO_MANY_ROLES }
    for (const role of added) {
      const outcome = await createRole(config.id, user, { preset: role.slug }, trx)
      if (!('role' in outcome)) throw new Error(`The role ${role.slug} of a template was refused`)
      held.add(role.slug)
    }
  }

  const taken = new Set((await workflowsOf(config, trx)).map((item) => item.slug))
  let copy = 1
  const suffixed = (text: string, separator: string) =>
    copy === 1 ? text : `${text}${separator}${copy}`
  while (taken.has(suffixed(workflow.slug, '-'))) copy += 1
  return {
    workflow: {
      ...workflow,
      slug: suffixed(workflow.slug, '-'),
      name: suffixed(workflow.name, ' '),
      graph: {
        ...workflow.graph,
        nodes: workflow.graph.nodes.map((node) =>
          node.kind === 'step' && node.role !== null && !held.has(node.role)
            ? { ...node, role: null }
            : node,
        ),
      },
    },
  }
}

/** Adds a workflow drawn by the owner or started from a template (`POST …/workflows`). */
export function createWorkflow(
  configId: number,
  user: User,
  from: { template: string; withRoles?: boolean } | WorkflowFields,
  client?: TransactionClientContract,
): Promise<WorkflowOutcome> {
  return slugSafe(() =>
    (client ?? db).transaction(async (trx) => {
      const config = await findOwnedAgentConfig(configId, user, trx)
      if (!config) return { notFound: AGENT_CONFIG_NOT_FOUND }
      const workflows = await workflowsOf(config, trx)
      if (workflows.length >= AGENT_WORKFLOWS_MAX) return { refused: TOO_MANY_WORKFLOWS }

      const checked =
        'template' in from
          ? await workflowFromTemplate(config, user, from, trx)
          : checkWorkflow(from)
      if ('refused' in checked) return checked
      if (workflows.some((item) => item.slug === checked.workflow.slug)) return { conflict: true }

      const workflow = await AgentConfigWorkflow.create(
        { ...checked.workflow, agentConfigId: config.id },
        { client: trx },
      )
      // Roles added on the way bumped the row in the database, not this copy of it.
      await config.useTransaction(trx).refresh()
      await bumpRevision(config, trx)
      return { config, workflow }
    }),
  )
}

/**
 * Changes a workflow (`PATCH …/workflows/:workflowId`): omitted fields keep their value. Moving a
 * node, a note or a frame changes no file, so it leaves the revision as it is.
 */
export function updateWorkflow(
  configId: number,
  workflowId: number,
  user: User,
  fields: Partial<WorkflowFields>,
  client?: TransactionClientContract,
): Promise<WorkflowOutcome> {
  return slugSafe(() =>
    (client ?? db).transaction(async (trx) => {
      const config = await findOwnedAgentConfig(configId, user, trx)
      if (!config) return { notFound: AGENT_CONFIG_NOT_FOUND }
      const workflows = await workflowsOf(config, trx)
      const workflow = workflows.find((item) => item.id === workflowId)
      if (!workflow) return { notFound: AGENT_WORKFLOW_NOT_FOUND }

      const stored = workflow.toWorkflow()
      const checked = checkWorkflow({ ...stored, ...fields })
      if ('refused' in checked) return checked
      const { slug } = checked.workflow
      if (workflows.some((item) => item.id !== workflow.id && item.slug === slug)) {
        return { conflict: true }
      }

      await workflow.useTransaction(trx).merge(checked.workflow).save()
      if (!sameWorkflowContent(stored, checked.workflow)) await bumpRevision(config, trx)
      return { config, workflow }
    }),
  )
}

/** Removes a workflow (`DELETE …/workflows/:workflowId`); null when done. */
export function removeWorkflow(
  configId: number,
  workflowId: number,
  user: User,
  client?: TransactionClientContract,
): Promise<NotFound | null> {
  return (client ?? db).transaction(async (trx) => {
    const config = await findOwnedAgentConfig(configId, user, trx)
    if (!config) return AGENT_CONFIG_NOT_FOUND
    const workflow = await workflowsOf(config, trx).where('id', workflowId).first()
    if (!workflow) return AGENT_WORKFLOW_NOT_FOUND

    await workflow.useTransaction(trx).delete()
    await bumpRevision(config, trx)
    return null
  })
}
