import { isDeepStrictEqual } from 'node:util'
import {
  acceptedProblem,
  type DraftTeam,
  type Role,
  RULE_PACKS,
  sameTeam,
  sameWorkflowContent,
  TEAM_LIMITS,
  type Workflow,
} from '@coreloom-uml/catalog'
import {
  AGENT_NOTES_MAX_LENGTH,
  AGENT_ROLES_MAX,
  AGENT_RULES_MAX,
  AGENT_SKILLS_MAX,
  AGENT_WORKFLOWS_MAX,
  type AgentRuleSource,
  TARGETS,
  type Target,
} from '#app/agent-configs/constants/agent-config'
import type {
  AgentMergeConflictsOutput,
  AgentReadyRuleOutput,
} from '#app/agent-configs/validators/agent-configs-output'

/*
 * Merging configurations into the content of a new one: a pure function, the sources are only
 * read. Everything adds up with duplicates dropped, except what cannot be held together: the
 * ready-made rules of a group (`acceptedProblem`) and two different roles, teams or workflows with one
 * slug. Those are conflicts, each settled by naming the source whose version is kept. Held skills add
 * up and never conflict.
 */

export type MergeSource = {
  id: number
  targets: Target[]
  notes: string | null
  readyRules: AgentReadyRuleOutput[]
  rules: { section: string; text: string; source: AgentRuleSource }[]
  roles: Role[]
  teams: DraftTeam[]
  /** The slug of the role the main session takes. */
  head: string | null
  workflows: Workflow[]
  skillIds: number[]
}

export type MergeChoices = {
  readyRules?: { slot: string; sourceId: number }[]
  roles?: { slug: string; sourceId: number }[]
  teams?: { slug: string; sourceId: number }[]
  workflows?: { slug: string; sourceId: number }[]
}

/** `changedTeams`: the names of the teams that lost an agent to an earlier one, or to the head. */
export type Merged = Omit<MergeSource, 'id'> & { changedTeams: string[] }

export type MergeOutcome =
  | { merged: Merged }
  /** Conflicts no choice settles yet: nothing can be created. */
  | { conflicts: AgentMergeConflictsOutput }
  | { refused: { error: { message: string } } }

function refused(message: string) {
  return { refused: { error: { message } } }
}

/** Keeps the first of the items that are equal. */
function distinct<T>(items: T[], same: (a: T, b: T) => boolean = isDeepStrictEqual): T[] {
  return items.filter((item, index) => items.findIndex((other) => same(other, item)) === index)
}

type Named = { slug: string; name: string; description: string }

/**
 * The sources' roles, teams or workflows, each slug once: the same thing held twice is one, and different
 * ones are a conflict until a choice names a source.
 */
function mergeBySlug<T extends Named>(
  held: { sourceId: number; items: T[] }[],
  choices: { slug: string; sourceId: number }[] | undefined,
  same: (a: T, b: T) => boolean,
): { kept: T[]; conflicts: AgentMergeConflictsOutput['roles'] } {
  const all = held.flatMap(({ sourceId, items }) => items.map((item) => ({ sourceId, item })))
  const kept: T[] = []
  const conflicts: AgentMergeConflictsOutput['roles'] = []
  for (const slug of new Set(all.map(({ item }) => item.slug))) {
    const options = distinct(
      all.filter(({ item }) => item.slug === slug),
      (a, b) => same(a.item, b.item),
    )
    const sourceId = choices?.find((choice) => choice.slug === slug)?.sourceId
    const chosen =
      options.length === 1 ? options[0] : options.find((option) => option.sourceId === sourceId)
    if (chosen) kept.push(chosen.item)
    else {
      conflicts.push({
        slug,
        options: options.map(({ sourceId: id, item: { name, description } }) => ({
          sourceId: id,
          name,
          description,
        })),
      })
    }
  }
  return { kept, conflicts }
}

/** What tells two teams of one slug apart: they may differ by their agents alone. */
const described = ({ purpose, mode, lead, members }: DraftTeam) =>
  `${purpose} (${mode}: ${[lead ?? 'no lead', ...members].join(', ')})`

/**
 * The sources' content merged, in the sources' order. A choice that names a source holding
 * nothing of its conflict settles nothing: the conflict is answered again.
 */
export function mergeSources(sources: MergeSource[], choices: MergeChoices = {}): MergeOutcome {
  const conflicts: AgentMergeConflictsOutput = {
    readyRules: [],
    roles: [],
    teams: [],
    workflows: [],
  }

  const readyRules: AgentReadyRuleOutput[] = []
  for (const group of RULE_PACKS.flatMap((pack) => pack.groups)) {
    // What each source holds in this group that the catalog still has, in catalog order.
    const held = sources
      .map((source) => ({
        sourceId: source.id,
        rules: group.rules.flatMap((rule) =>
          source.readyRules
            .filter((row) => row.slot === group.slot && row.rule === rule.id)
            .map((row) => ({ rule: row.rule, value: row.value })),
        ),
      }))
      .filter((option) => option.rules.length > 0)
    const all = distinct(held.flatMap((option) => option.rules))
    let kept = all
    if (acceptedProblem(group, all) !== null) {
      const options = distinct(held, (a, b) => isDeepStrictEqual(a.rules, b.rules))
      const sourceId = choices.readyRules?.find((choice) => choice.slot === group.slot)?.sourceId
      const chosen = options.find((option) => option.sourceId === sourceId)
      if (!chosen) {
        conflicts.readyRules.push({ slot: group.slot, options })
        continue
      }
      kept = chosen.rules
    }
    readyRules.push(...kept.map((rule) => ({ slot: group.slot, ...rule })))
  }

  const { kept: roles, conflicts: roleConflicts } = mergeBySlug(
    sources.map((source) => ({ sourceId: source.id, items: source.roles })),
    choices.roles,
    isDeepStrictEqual,
  )
  conflicts.roles = roleConflicts
  const { kept: keptTeams, conflicts: teamConflicts } = mergeBySlug(
    sources.map((source) => ({
      sourceId: source.id,
      items: source.teams.map((team) => ({ ...team, description: described(team) })),
    })),
    choices.teams,
    sameTeam,
  )
  conflicts.teams = teamConflicts
  const { kept: workflows, conflicts: workflowConflicts } = mergeBySlug(
    sources.map((source) => ({ sourceId: source.id, items: source.workflows })),
    choices.workflows,
    sameWorkflowContent,
  )
  conflicts.workflows = workflowConflicts

  const rules = distinct(
    sources.flatMap((source) => source.rules),
    (a, b) => a.section === b.section && a.text === b.text,
  )
  const notes = [
    ...new Set(sources.map((source) => source.notes?.trim() ?? '').filter(Boolean)),
  ].join('\n\n')

  // Limits first: no point in settling conflicts for a merge that cannot be created.
  if (rules.length > AGENT_RULES_MAX) {
    return refused(
      `Together they hold ${rules.length} rules; a configuration holds at most ${AGENT_RULES_MAX}.`,
    )
  }
  if (roles.length + conflicts.roles.length > AGENT_ROLES_MAX) {
    return refused(`Together they hold more than ${AGENT_ROLES_MAX} roles.`)
  }
  if (keptTeams.length + conflicts.teams.length > TEAM_LIMITS.perConfig) {
    return refused(`Together they hold more than ${TEAM_LIMITS.perConfig} teams.`)
  }
  if (workflows.length + conflicts.workflows.length > AGENT_WORKFLOWS_MAX) {
    return refused(`Together they hold more than ${AGENT_WORKFLOWS_MAX} workflows.`)
  }
  const skillIds = [...new Set(sources.flatMap((source) => source.skillIds))]
  if (skillIds.length > AGENT_SKILLS_MAX) {
    return refused(
      `Together they hold ${skillIds.length} skills; a configuration holds at most ${AGENT_SKILLS_MAX}.`,
    )
  }
  if (notes.length > AGENT_NOTES_MAX_LENGTH) {
    return refused(`Together their notes exceed ${AGENT_NOTES_MAX_LENGTH} characters.`)
  }
  if (Object.values(conflicts).some((list) => list.length > 0)) return { conflicts }

  // An agent is in one team at most, and the one whose role the main session takes in none.
  const head = sources.find((source) => source.head !== null)?.head ?? null
  const taken = new Set([head])
  const changedTeams: string[] = []
  const teams = keptTeams.map(({ description: _description, ...team }): DraftTeam => {
    const lead = taken.has(team.lead) ? null : team.lead
    const members = team.members.filter((member) => !taken.has(member))
    if (lead !== team.lead || members.length < team.members.length) changedTeams.push(team.name)
    for (const agent of [lead, ...members]) taken.add(agent)
    return { ...team, lead, members }
  })

  return {
    merged: {
      targets: TARGETS.filter((target) =>
        sources.some((source) => source.targets.includes(target)),
      ),
      notes: notes || null,
      readyRules,
      rules,
      roles,
      teams,
      head,
      changedTeams,
      workflows,
      skillIds,
    },
  }
}
