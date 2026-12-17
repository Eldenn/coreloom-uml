import { z } from 'zod'
import { ROLE_SLUG, ROLE_SLUG_MAX_LENGTH } from '../roles/role.ts'

/**
 * A team of agents: a lead that starts its members and reports once. Above every team stands the
 * main session, which may take one agent's role (the head). No team holds another.
 */
export const TEAM_LIMITS = {
  perConfig: 10,
  /** Beside the lead. */
  members: 5,
  name: 100,
  purpose: 300,
  slug: 64,
} as const

export const TeamMode = { Together: 'together', Parallel: 'parallel' } as const
export type TeamMode = (typeof TeamMode)[keyof typeof TeamMode]

/** Agents are named by their slugs. */
export type Team = {
  slug: string
  name: string
  purpose: string
  mode: TeamMode
  lead: string
  members: string[]
}

/** As stored: without a lead or a member it is incomplete, and left out of the files. */
export type DraftTeam = Omit<Team, 'lead'> & { lead: string | null }

const line = (max: number) =>
  z
    .string()
    .max(max)
    .refine((text) => !/[\r\n]/.test(text), { message: 'One line only' })
    .refine((text) => text.trim() !== '', { message: 'A line cannot be blank' })
const agent = z.string().max(ROLE_SLUG_MAX_LENGTH).regex(ROLE_SLUG)

const fields = {
  slug: z.string().max(TEAM_LIMITS.slug).regex(ROLE_SLUG),
  name: line(TEAM_LIMITS.name),
  purpose: line(TEAM_LIMITS.purpose),
  mode: z.enum(TeamMode),
  members: z.array(agent).max(TEAM_LIMITS.members),
}
const agentsOf = ({ lead, members }: DraftTeam) => (lead === null ? members : [lead, ...members])
const onceEach = (team: DraftTeam) => new Set(agentsOf(team)).size === agentsOf(team).length
const TWICE = { message: 'An agent is in the team twice' }

export const teamSchema: z.ZodType<Team> = z
  .object({ ...fields, members: fields.members.min(1), lead: agent })
  .strict()
  .refine(onceEach, TWICE)

export const draftTeamSchema: z.ZodType<DraftTeam> = z
  .object({ ...fields, lead: agent.nullable() })
  .strict()
  .refine(onceEach, TWICE)

export type Organisation = { teams: Team[]; head: string | null }

const repeated = (items: readonly string[]) =>
  items.find((item, index) => items.indexOf(item) !== index)

/** Why teams and a head cannot be stored together, or null. Incomplete teams may be. */
export function organisationProblem(
  { teams, head }: { teams: readonly DraftTeam[]; head: string | null },
  roles: readonly string[],
): string | null {
  if (teams.length > TEAM_LIMITS.perConfig)
    return `There are more than ${TEAM_LIMITS.perConfig} teams`
  const slug = repeated(teams.map((team) => team.slug))
  if (slug !== undefined) return `Two teams have the same slug: ${slug}`
  const agents = teams.flatMap(agentsOf)
  const unknown = [...agents, ...(head === null ? [] : [head])].find(
    (item) => !roles.includes(item),
  )
  if (unknown !== undefined) return `No such agent: ${unknown}`
  const twice = repeated(agents)
  if (twice !== undefined) return `An agent is in two teams: ${twice}`
  return head !== null && agents.includes(head)
    ? `The agent whose role the main session takes is in a team: ${head}`
    : null
}

/** What can be rendered: the complete teams that hold together with those kept before them. */
export function parseOrganisation(
  input: { teams: readonly unknown[]; head: string | null },
  roles: readonly string[],
): Organisation {
  const head = input.head !== null && roles.includes(input.head) ? input.head : null
  const teams: Team[] = []
  for (const team of input.teams) {
    const parsed = teamSchema.safeParse(team)
    if (!parsed.success) continue
    if (organisationProblem({ teams: [...teams, parsed.data], head }, roles) === null) {
      teams.push(parsed.data)
    }
  }
  return { teams, head }
}

/** Same content, whatever the order of the members. */
export function sameTeam(a: DraftTeam, b: DraftTeam): boolean {
  const content = ({ slug, name, purpose, mode, lead, members }: DraftTeam) =>
    JSON.stringify([slug, name, purpose, mode, lead, [...members].sort()])
  return content(a) === content(b)
}
