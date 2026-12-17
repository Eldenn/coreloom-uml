import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  type DraftTeam,
  organisationProblem,
  sameTeam,
  TEAM_LIMITS,
  type Team,
  teamSchema,
} from '@coreloom-uml/catalog'
import type AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigRole from '#app/agent-configs/models/agent-config-role'
import AgentConfigTeam from '#app/agent-configs/models/agent-config-team'
import { rolesOf } from '#app/agent-configs/services/agent-roles'
import {
  AGENT_CONFIG_NOT_FOUND,
  AGENT_TEAM_NOT_FOUND,
  bumpRevision,
  findOwnedAgentConfig,
} from '#app/agent-configs/services/owned-agent-config'
import { slugOf, unusedName } from '#app/agent-configs/services/slugs'
import type User from '#app/users/models/user'

/*
 * The only writer of the teams, of a role's `teamId` and of a configuration's `headRoleId`. Each
 * write runs in one transaction with the configuration locked (a savepoint of `client` when given)
 * and checks the whole organisation with the catalog's `organisationProblem`.
 */

type Refusal = { error: { message: string; problems?: string[] } }
type NotFound = { error: { message: string } }
export type TeamFields = Omit<Team, 'slug'>
export type TeamOutcome =
  | { notFound: NotFound }
  | { refused: Refusal }
  | { config: AgentConfig; team: AgentConfigTeam }
export type HeadOutcome =
  | { notFound: NotFound }
  | { refused: Refusal }
  | { config: AgentConfig; head: string | null }

export const TOO_MANY_TEAMS = {
  error: { message: `A configuration holds at most ${TEAM_LIMITS.perConfig} teams.` },
} as const

type StoredTeam = { row: AgentConfigTeam; team: DraftTeam }

const refusal = (problems: string[]) => ({
  refused: { error: { message: 'Invalid team', problems } },
})

/** In id order, with its agents in id order. */
export async function teamsOf(
  config: AgentConfig,
  client?: TransactionClientContract,
): Promise<StoredTeam[]> {
  const roles = await rolesOf(config, client)
  const rows = await AgentConfigTeam.query({ client })
    .where('agentConfigId', config.id)
    .orderBy('id')
  return rows.map((row) => ({ row, team: row.toTeam(roles) }))
}

/** Stores a team `organisationProblem` found nothing against; its agents leave their former one. */
async function store(
  row: AgentConfigTeam,
  team: DraftTeam,
  roles: readonly AgentConfigRole[],
  trx: TransactionClientContract,
) {
  const { slug, name, purpose, mode, lead, members } = team
  const leadRoleId = roles.find((role) => role.slug === lead)?.id ?? null
  await row.useTransaction(trx).merge({ slug, name, purpose, mode, leadRoleId }).save()
  const agents = roles.filter((role) => role.slug === lead || members.includes(role.slug))
  const ids = agents.map((role) => role.id)
  const rolesQuery = () => AgentConfigRole.query({ client: trx })
  await rolesQuery().where('teamId', row.id).whereNotIn('id', ids).update({ teamId: null })
  await rolesQuery().whereIn('id', ids).update({ teamId: row.id })
}

/** Checks a team against the others, then stores it; `row` is null for a new one. */
async function writeTeam(
  config: AgentConfig,
  current: StoredTeam | null,
  fields: TeamFields & { slug: string },
  teams: readonly StoredTeam[],
  trx: TransactionClientContract,
): Promise<TeamOutcome> {
  const parsed = teamSchema.safeParse(fields)
  if (!parsed.success) {
    return refusal(
      parsed.error.issues.map((issue) =>
        issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message,
      ),
    )
  }
  const team = parsed.data
  const agents = [team.lead, ...team.members]
  const roles = await rolesOf(config, trx)
  // A member moves from its former team; the lead of another one does not.
  const others = teams
    .filter(({ row }) => row.id !== current?.row.id)
    .map(({ team: other }) => ({
      ...other,
      members: other.members.filter((member) => !agents.includes(member)),
    }))
  const problem = organisationProblem(
    {
      teams: [...others, team],
      head: roles.find((role) => role.id === config.headRoleId)?.slug ?? null,
    },
    roles.map((role) => role.slug),
  )
  if (problem) return refusal([problem])
  if (current && sameTeam(current.team, team)) return { config, team: current.row }

  const row = current?.row ?? new AgentConfigTeam().merge({ agentConfigId: config.id })
  await store(row, team, roles, trx)
  await bumpRevision(config, trx)
  return { config, team: row }
}

/**
 * Adds a team (`POST …/teams`). Its slug comes from its name; only a template gives one (`slug`),
 * so that its steps keep naming the team.
 */
export function createTeam(
  configId: number,
  user: User,
  { slug, ...fields }: TeamFields & { slug?: string },
  client?: TransactionClientContract,
): Promise<TeamOutcome> {
  return (client ?? db).transaction(async (trx) => {
    const config = await findOwnedAgentConfig(configId, user, trx)
    if (!config) return { notFound: AGENT_CONFIG_NOT_FOUND }
    const teams = await teamsOf(config, trx)
    const taken = teams.map(({ team }) => team.slug)
    const own = slug ?? unusedName(slugOf(fields.name), '-', taken, TEAM_LIMITS.slug)
    return writeTeam(config, null, { ...fields, slug: own }, teams, trx)
  })
}

/** Changes a team (`PATCH …/teams/:teamId`): omitted fields keep their value, the slug always. */
export function updateTeam(
  configId: number,
  teamId: number,
  user: User,
  fields: Partial<TeamFields>,
  client?: TransactionClientContract,
): Promise<TeamOutcome> {
  return (client ?? db).transaction(async (trx) => {
    const config = await findOwnedAgentConfig(configId, user, trx)
    if (!config) return { notFound: AGENT_CONFIG_NOT_FOUND }
    const teams = await teamsOf(config, trx)
    const current = teams.find(({ row }) => row.id === teamId)
    if (!current) return { notFound: AGENT_TEAM_NOT_FOUND }
    // An incomplete team has no lead: the schema refuses it unless one is given.
    return writeTeam(config, current, { ...current.team, ...fields } as Team, teams, trx)
  })
}

/** Removes a team (`DELETE …/teams/:teamId`), never its agents; null when done. */
export function removeTeam(
  configId: number,
  teamId: number,
  user: User,
  client?: TransactionClientContract,
): Promise<NotFound | null> {
  return (client ?? db).transaction(async (trx) => {
    const config = await findOwnedAgentConfig(configId, user, trx)
    if (!config) return AGENT_CONFIG_NOT_FOUND
    const current = (await teamsOf(config, trx)).find(({ row }) => row.id === teamId)
    if (!current) return AGENT_TEAM_NOT_FOUND
    await current.row.useTransaction(trx).delete()
    await bumpRevision(config, trx)
    return null
  })
}

/** Gives the main session an agent's role (`PUT …/head`), or none. */
export function setHead(
  configId: number,
  user: User,
  head: string | null,
  client?: TransactionClientContract,
): Promise<HeadOutcome> {
  return (client ?? db).transaction(async (trx) => {
    const config = await findOwnedAgentConfig(configId, user, trx)
    if (!config) return { notFound: AGENT_CONFIG_NOT_FOUND }
    const roles = await rolesOf(config, trx)
    const teams = (await teamsOf(config, trx)).map(({ team }) => team)
    const problem = organisationProblem(
      { teams, head },
      roles.map((role) => role.slug),
    )
    if (problem) return refusal([problem])
    const headRoleId = roles.find((role) => role.slug === head)?.id ?? null
    if (config.headRoleId !== headRoleId) {
      config.headRoleId = headRoleId
      await bumpRevision(config, trx)
    }
    return { config, head }
  })
}

/** For a merge and an import: stores teams that `organisationProblem` found nothing against. */
export async function insertTeams(
  config: AgentConfig,
  teams: readonly DraftTeam[],
  head: string | null,
  trx: TransactionClientContract,
): Promise<void> {
  const roles = await rolesOf(config, trx)
  for (const team of teams) {
    await store(new AgentConfigTeam().merge({ agentConfigId: config.id }), team, roles, trx)
  }
  const headRoleId = roles.find((role) => role.slug === head)?.id ?? null
  if (headRoleId !== null) await config.useTransaction(trx).merge({ headRoleId }).save()
}
