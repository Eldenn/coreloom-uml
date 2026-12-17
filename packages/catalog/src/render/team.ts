import { RIGHTS, Right, type Role } from '../roles/role.ts'
import { type Organisation, type Team, TeamMode } from '../teams/team.ts'
import { inlineMarkdown } from './markdown.ts'

/** Where an agent stands on the organisation chart; `below` are the agents it starts. */
export type RolePlace =
  | { kind: 'lead'; team: Team; below: Role[] }
  | { kind: 'head'; below: Role[] }
  | { kind: 'member'; team: Team; lead: Role }

/** Null for an agent of no team, which the main session starts directly. */
export function placeOf(
  slug: string,
  { teams, head }: Organisation,
  roles: readonly Role[],
): RolePlace | null {
  if (slug === head) return { kind: 'head', below: roles.filter((role) => role.slug !== slug) }
  const bySlug = (agent: string) => roles.filter((role) => role.slug === agent)
  for (const team of teams) {
    if (team.lead === slug) return { kind: 'lead', team, below: team.members.flatMap(bySlug) }
    const [lead] = bySlug(team.lead)
    if (lead && team.members.includes(slug)) return { kind: 'member', team, lead }
  }
  return null
}

/** The agents a session started as this role may start: they get no more than that session has. */
export const agentsBelow = (place: RolePlace | null | undefined): Role[] =>
  place?.kind === 'lead' || place?.kind === 'head' ? place.below : []

/** The rights such a session needs for all of them to work: its own and theirs. */
export function reach(role: Role, place: RolePlace | null | undefined): Right[] {
  const agents = [role, ...agentsBelow(place)]
  return RIGHTS.filter((right) => agents.some((agent) => agent.rights.includes(right)))
}

const code = (text: string) => `\`${text}\``
const either = (paths: readonly string[]) => paths.map(code).join(' or ')
/** A typed line, closed so that another sentence can follow. */
const sentence = (text: string) => inlineMarkdown(text).replace(/([^.!?…])$/, '$1.')

const COST = 'a team costs several times the tokens of one agent.'

/**
 * The `Teams` section of AGENTS.md, the only place that says how a team is called. Every agent reads
 * AGENTS.md, so it opens by saying who it is for. `files` are the files of each role, whatever the
 * tool: null without any, since there is then no agent to start.
 */
export function renderTeams(
  { teams, head }: Organisation,
  files: ReadonlyMap<string, readonly string[]>,
): string | null {
  const headFiles = head === null ? [] : (files.get(head) ?? [])
  const leadFiles = teams.flatMap((team) => files.get(team.lead) ?? [])
  if (headFiles.length === 0 && leadFiles.length === 0) return null
  const folders = [...new Set(leadFiles.map((path) => path.slice(0, path.lastIndexOf('/'))))]

  const others = head === null ? '' : ` (other than ${code(head)})`
  const asHead = headFiles.length > 0 ? ` Read ${either(headFiles)} first and act as it says.` : ''
  return [
    `This section is for the main session, the one the person talks to. Skip it if another agent started you, or if you were started as one of this project's agents${others}: follow that agent's file instead.`,
    ...(teams.length === 0 ? [asHead.trim()] : [`You are in charge of every team below.${asHead}`]),
    ...(teams.length === 0
      ? []
      : [
          'To hand work to a team, pick the one whose purpose fits, and start its lead with the whole task and what it needs to know: it sees nothing of this conversation. Tell it that it is the lead and does this task only. Its report may come in a later turn: until then, change no file and start nothing that depends on it.',
          head === null
            ? `Do a small task yourself: ${COST}`
            : `Give a small task to one agent rather than a team, and tell a lead to work alone: ${COST}`,
          'When a lead hands back one brief per member, start each member with its brief, then start the lead again with its plan and their results. When its report opens with a question, ask the person, then start it again with its report and the answer.',
          `If your tool cannot start agents, do the work yourself: read the lead's file, then that of each member you need, and take their parts in turn, without handing back briefs. Their files are in ${either(folders)}.`,
          teams
            .map(
              ({ name, purpose, lead, members }) =>
                `- **${inlineMarkdown(name)}**: ${sentence(purpose)} Lead: ${code(lead)}. Members: ${members.map(code).join(', ')}.`,
            )
            .join('\n'),
        ]),
  ].join('\n\n')
}

/** What opens the list of workflows once an agent may start others. */
export const WORKFLOWS_OF_MAIN =
  'Workflows are for the main session. If another agent started you, start none: do the task you were given.'

const WORTH = 'You were given this task because it is worth a team'

const HOW: Record<TeamMode, string> = {
  [TeamMode.Together]: `${WORTH}. Work on it together, in this order:

1. Ask each member whose field the task touches for advice. They write no file at this point.
2. Produce the result yourself.
3. Have those members review it, and correct it from what they say. Do this twice at most, and never skip the first review.
4. Report, with any disagreement that is still open.`,
  [TeamMode.Parallel]: `${WORTH}: what falls in a member's field goes to that member, even when you could do it yourself. Split the task into parts that touch different files, naming in each brief the files that member may change. Do two parts that need the same file one after the other. Once all are done, put the results together and check the whole.`,
}

/**
 * The `Team` section of a lead's or a member's file; null for anyone else. `claudeCode`: its `Agent`
 * tool starts agents in the background, and under `claude -p` a lead would not wait for them.
 */
export function teamLines(
  role: Role,
  place: RolePlace | null | undefined,
  { claudeCode = false } = {},
): string | null {
  if (!place || place.kind === 'head') return null
  const { team } = place
  const name = `**${inlineMarkdown(team.name)}**`
  if (place.kind === 'member') {
    return [
      `You work in the team ${name}, led by ${code(team.lead)}. Start no other agent and no workflow. Hand your result back to the agent that started you, and your questions with it.`,
      ...(team.mode === TeamMode.Parallel
        ? [
            'Other members may be changing other files in this same folder. Change only the files your brief names. When a check fails because of a file that is not yours, say so and leave it. Do not commit unless your brief tells you to.',
          ]
        : []),
    ].join('\n\n')
  }
  const foreground = claudeCode
    ? ' When your `Agent` tool offers `run_in_background`, set it to `false`, and start several members in one message when they work at the same time.'
    : ''
  return [
    `You lead the team ${name}: ${sentence(team.purpose)}`,
    'Do only the task you were given. Start no workflow from AGENTS.md, and never start an agent of your own name or the one that started you.',
    'Told to work alone, start no member and skip the rest of this section.',
    'Its members:',
    place.below
      .map(
        (member) =>
          `- ${code(member.slug)} (${inlineMarkdown(member.name)}): ${inlineMarkdown(member.description)}`,
      )
      .join('\n'),
    HOW[team.mode],
    ...(role.rights.includes(Right.Write)
      ? []
      : [
          'You may not change files yourself: a member that may does it from your brief, and otherwise the document goes in your report.',
        ]),
    `Start your own members only, and leave out only one whose field the task does not touch. Give each a brief that stands on its own: it sees nothing of your conversation. Wait for every result before you report.${foreground}`,
    'If another agent started you, you cannot ask the person: when a question blocks you, stop and put it first in your report.',
    'If you cannot start an agent, hand back your plan and one brief per member, once. Started again with their results, finish the task alone.',
  ].join('\n\n')
}
