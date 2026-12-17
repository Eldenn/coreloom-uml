// The organisation chart of a configuration's agents, and what its teams leave possible. Pure: the
// API checks every team again.
import type { AgentGraphEdge, AgentGraphNode, AgentGraphTeam } from '@/components/ui/agent-graph'
import type { AgentConfig } from '@/lib/agent-configs'

/** Limits the API checks, repeated so the form says them before the server does. */
export const TEAMS_MAX = 10
export const TEAM_MEMBERS_MAX = 5
export const TEAM_NAME_MAX_LENGTH = 100
export const TEAM_PURPOSE_MAX_LENGTH = 300

/** The main session in the chart; no slug can be it. */
export const MAIN = ':main'

type Team = Pick<AgentConfig['teams'][number], 'slug' | 'name' | 'lead' | 'members' | 'complete'>
interface Organisation {
  roles: Pick<AgentConfig['roles'][number], 'slug' | 'name'>[]
  teams: Team[]
  /** The slug of the role the main session takes. */
  head: string | null
}

const agentsOf = ({ lead, members }: Team) => (lead === null ? members : [lead, ...members])

/** The main session, then each team and the agents of none. The head is the main session itself. */
export function teamChart({ roles, teams, head }: Organisation, mainSession: string) {
  const nameOf = (slug: string) => roles.find((role) => role.slug === slug)?.name ?? slug
  const teamed = teams.flatMap(agentsOf)
  const free = roles.map((role) => role.slug).filter((s) => s !== head && !teamed.includes(s))

  const agents: AgentGraphNode[] = [
    { id: MAIN, name: mainSession, ...(head === null ? {} : { role: nameOf(head) }) },
    ...teams.flatMap((team) =>
      agentsOf(team).map((slug) => ({ id: slug, name: nameOf(slug), team: team.slug })),
    ),
    ...free.map((slug) => ({ id: slug, name: nameOf(slug) })),
  ]
  const delegates = (from: string, to: string): AgentGraphEdge => ({ from, to, kind: 'delegates' })
  const edges = [
    ...teams.flatMap(({ lead, members }) => [
      ...(lead === null ? [] : [delegates(MAIN, lead)]),
      ...members.map((member) => delegates(lead ?? MAIN, member)),
    ]),
    ...free.map((slug) => delegates(MAIN, slug)),
  ]
  const frames: AgentGraphTeam[] = teams.map(({ slug, name }) => ({ id: slug, name }))
  return { agents, edges, teams: frames }
}

/** The team an agent is in, one at most. */
export const agentTeam = <T extends Team>(teams: readonly T[], slug: string): T | undefined =>
  teams.find((team) => agentsOf(team).includes(slug))

/** Why an agent cannot join `team` (a new one without it): it leads another, or it is the head. */
export function placeProblem(
  { teams, head }: Pick<Organisation, 'teams' | 'head'>,
  slug: string,
  team?: string,
): 'head' | 'lead' | null {
  if (slug === head) return 'head'
  return teams.some((other) => other.slug !== team && other.lead === slug) ? 'lead' : null
}

/** Why no team can be made, or null. */
export function teamBlocker(config: Organisation): 'agents' | 'full' | null {
  if (config.teams.length >= TEAMS_MAX) return 'full'
  return config.roles.filter(({ slug }) => placeProblem(config, slug) === null).length < 2
    ? 'agents'
    : null
}

/** The other teams these agents leave for `team`, and whether each stops being complete. */
export function teamsLeft(teams: readonly Team[], agents: readonly string[], team?: string) {
  return teams
    .filter(({ slug, members }) => slug !== team && members.some((item) => agents.includes(item)))
    .map(({ name, members, complete }) => ({
      name,
      incomplete: complete && members.every((member) => agents.includes(member)),
    }))
}
