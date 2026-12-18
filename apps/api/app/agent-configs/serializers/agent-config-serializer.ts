import {
  isAppliedRule,
  missingReferences,
  parseTools,
  RULE_PACKS,
  type RulePack,
  ruleSections,
  ruleTitle,
  teamSchema,
  workflowProblems,
} from '@coreloom-uml/catalog'
import type AgentConfig from '#app/agent-configs/models/agent-config'
import type AgentConfigGeneration from '#app/agent-configs/models/agent-config-generation'
import type AgentConfigRole from '#app/agent-configs/models/agent-config-role'
import type AgentConfigRule from '#app/agent-configs/models/agent-config-rule'
import type AgentConfigSkill from '#app/agent-configs/models/agent-config-skill'
import type AgentConfigTeam from '#app/agent-configs/models/agent-config-team'
import type AgentConfigTool from '#app/agent-configs/models/agent-config-tool'
import type AgentConfigWorkflow from '#app/agent-configs/models/agent-config-workflow'
import type WorkflowTemplate from '#app/agent-configs/models/workflow-template'
import type {
  AgentConfigDetailOutput,
  AgentConfigOutput,
  AgentGenerationOutput,
  AgentGenerationSummaryOutput,
  AgentReadyRuleOutput,
  AgentRoleOutput,
  AgentRuleOutput,
  AgentTeamOutput,
  AgentToolOutput,
  AgentWorkflowOutput,
  RulePackOutput,
  WorkflowTemplateOutput,
} from '#app/agent-configs/validators/agent-configs-output'

export function serializeRulePack(pack: RulePack): RulePackOutput {
  return {
    id: pack.id,
    title: pack.title,
    description: pack.description,
    sections: [...pack.sections],
    groups: pack.groups.map((group) => ({
      slot: group.slot,
      section: group.section,
      label: group.label,
      help: group.help ?? null,
      pick: group.pick,
      lines: [...(group.lines ?? [])],
      rules: group.rules.map((rule) => ({
        id: rule.id,
        title: ruleTitle(group, rule),
        lines: [...rule.lines],
        input: rule.input === true,
        alone: rule.alone === true,
        applied: isAppliedRule(group.slot, rule.id),
      })),
    })),
  }
}

/** Expects `projects` preloaded, in id order. */
export function serializeAgentConfig(config: AgentConfig): AgentConfigOutput {
  return {
    id: config.id,
    projects: config.projects.map(({ id, name }) => ({ id, name })),
    name: config.name,
    targets: config.targets,
    notes: config.notes,
    revision: config.revision,
    createdAt: config.createdAt.toISO() ?? '',
    updatedAt: config.updatedAt.toISO() ?? '',
  }
}

export function serializeAgentRule(rule: AgentConfigRule): AgentRuleOutput {
  return {
    id: rule.id,
    section: rule.section,
    text: rule.text,
    source: rule.source,
    position: rule.position,
    createdAt: rule.createdAt.toISO() ?? '',
    updatedAt: rule.updatedAt.toISO() ?? '',
  }
}

export function serializeAgentRole(role: AgentConfigRole): AgentRoleOutput {
  return {
    id: role.id,
    ...role.toRole(),
    createdAt: role.createdAt.toISO() ?? '',
    updatedAt: role.updatedAt.toISO() ?? '',
  }
}

/** Expects the configuration's `roles` preloaded. */
export function serializeAgentTeam(row: AgentConfigTeam, config: AgentConfig): AgentTeamOutput {
  const team = row.toTeam(config.roles)
  return {
    id: row.id,
    ...team,
    complete: teamSchema.safeParse(team).success,
    createdAt: row.createdAt.toISO() ?? '',
    updatedAt: row.updatedAt.toISO() ?? '',
  }
}

/** Expects the configuration's `roles`, `teams` and `tools` preloaded (`sharedInputs`). */
export function serializeAgentWorkflow(
  workflow: AgentConfigWorkflow,
  config: AgentConfig,
): AgentWorkflowOutput {
  const held = {
    roles: config.roles.map((role) => role.slug),
    // An incomplete team is left out of the files, like one that is gone.
    teams: config.teams
      .map((row) => serializeAgentTeam(row, config))
      .filter((team) => team.complete)
      .map((team) => team.slug),
    tools: config.tools.map((tool) => tool.slug),
  }
  return {
    id: workflow.id,
    ...workflow.toWorkflow(),
    problems: workflowProblems(workflow),
    missing: missingReferences(workflow, held),
    createdAt: workflow.createdAt.toISO() ?? '',
    updatedAt: workflow.updatedAt.toISO() ?? '',
  }
}

export function serializeWorkflowTemplate(template: WorkflowTemplate): WorkflowTemplateOutput {
  const { id, name, description, graph, roles, teams } = template
  return {
    id,
    name,
    description,
    graph,
    roles,
    teams,
    problems: workflowProblems({ graph }),
    createdAt: template.createdAt.toISO() ?? '',
    updatedAt: template.updatedAt.toISO() ?? '',
  }
}

/** Expects `values` preloaded when there may be some (`loadToolsWithValues`). */
export function serializeAgentTool(tool: AgentConfigTool): AgentToolOutput {
  const values = tool.$preloaded.values ? tool.values : []
  return {
    id: tool.id,
    ...tool.toTool(),
    registry:
      tool.registryName && tool.registryVersion
        ? { name: tool.registryName, version: tool.registryVersion }
        : null,
    values: values.map((value) => ({
      name: value.name,
      hint: value.valueHint,
      updatedAt: value.updatedAt.toISO() ?? '',
    })),
    createdAt: tool.createdAt.toISO() ?? '',
    updatedAt: tool.updatedAt.toISO() ?? '',
  }
}

export function serializeAgentGenerationSummary(
  generation: AgentConfigGeneration,
): AgentGenerationSummaryOutput {
  return {
    id: generation.id,
    projectId: generation.projectId,
    revision: generation.revision,
    catalogVersion: generation.catalogVersion,
    paths: generation.files.map((file) => file.path),
    createdAt: generation.createdAt.toISO() ?? '',
  }
}

export function serializeAgentGeneration(generation: AgentConfigGeneration): AgentGenerationOutput {
  return {
    ...serializeAgentGenerationSummary(generation),
    agentConfigId: generation.agentConfigId,
    files: generation.files,
    recommendations: generation.recommendations,
    skills: { ...generation.skills, held: generation.skills.held ?? [] },
    targets: generation.inputs.targets,
    roles: generation.roles,
    tools: parseTools(generation.inputs.tools ?? []),
  }
}

/**
 * The ready-made rules a configuration holds that the catalog still has, in catalog order (packs,
 * groups, then each group's rules).
 */
export function heldReadyRules(rows: readonly AgentReadyRuleOutput[]): AgentReadyRuleOutput[] {
  return RULE_PACKS.flatMap((pack) =>
    pack.groups.flatMap((group) =>
      group.rules.flatMap((rule) =>
        rows
          .filter((row) => row.slot === group.slot && row.rule === rule.id)
          .map(({ slot, rule: id, value }) => ({ slot, rule: id, value })),
      ),
    ),
  )
}

/** Held skills in name order, then slug order (`skill` preloaded). */
export function byName(rows: AgentConfigSkill[]): AgentConfigSkill[] {
  return [...rows].sort(
    (a, b) => a.skill.name.localeCompare(b.skill.name) || a.skill.slug.localeCompare(b.skill.slug),
  )
}

/**
 * Expects `readyRules`, `rules`, `roles`, `teams`, `headRole`, `workflows` and `tools` and `projects` preloaded (`agentConfigImpacts` loads
 * them), rules in position order, the others in id order (tools with their `values` for the hints), and
 * `skills` with their `skill`.
 */
export function serializeAgentConfigDetail(
  config: AgentConfig,
  diagrams: AgentConfigDetailOutput['diagrams'],
): AgentConfigDetailOutput {
  return {
    ...serializeAgentConfig(config),
    ruleSections: ruleSections(RULE_PACKS),
    readyRules: heldReadyRules(config.readyRules),
    rules: config.rules.map(serializeAgentRule),
    roles: config.roles.map(serializeAgentRole),
    teams: config.teams.map((team) => serializeAgentTeam(team, config)),
    head: config.headRole?.slug ?? null,
    workflows: config.workflows.map((workflow) => serializeAgentWorkflow(workflow, config)),
    tools: config.tools.map(serializeAgentTool),
    skills: byName(config.skills).map(({ skill }) => ({
      slug: skill.slug,
      name: skill.name,
      description: skill.description,
      url: skill.url,
    })),
    diagrams,
  }
}
