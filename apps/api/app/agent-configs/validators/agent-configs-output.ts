import type {
  AgentContextFile,
  AgentContextRole,
  AgentTool,
  DraftTeam,
  Localized,
  Recommendation,
  Role,
  RoleSuggestion,
  RulePick,
  Team,
  Workflow,
  WorkflowProblem,
} from '@coreloom-uml/catalog'
import type { AgentRuleSource, Target } from '#app/agent-configs/constants/agent-config'
import type { AgentGenerationSkills } from '#app/agent-configs/models/agent-config-generation'
import type { AgentConfigImpact } from '#app/agent-configs/services/agent-context'
import type { MessageOutput } from '#app/assistant/validators/assistant-output'
import type { DiagramKind } from '#app/diagrams/constants/diagram'
import type { ResearchStep } from '#app/research/services/research-progress'
import type { Paginated } from '#app/shared/pagination/paginate'

/** A ready-made rule of the catalog, as the screen shows it. */
export type ReadyRuleOutput = {
  /** Unique in its group. */
  id: string
  /** Its name: its label, or its first line. */
  title: Localized
  /** The lines it writes in its group's section; `{value}` stands for the typed text or its id. */
  lines: string[]
  /** Accepted with a text typed by the owner. */
  input: boolean
  /** Cannot be held together with another rule of its group. */
  alone: boolean
  /** Accepting it also changes a generated file besides AGENTS.md (settings, hook, workflow…). */
  applied: boolean
}

/** The ready-made rules about one aspect of the work, identified by its slot. */
export type RuleGroupOutput = {
  slot: string
  section: string
  label: Localized
  help: Localized | null
  /** How many of its rules a configuration may hold. */
  pick: RulePick
  /** Written once, after the accepted rules' own lines. */
  lines: string[]
  rules: ReadyRuleOutput[]
}

/** A rule pack of the catalog, as listed by `GET /rule-packs`. */
export type RulePackOutput = {
  id: string
  title: Localized
  description: Localized
  /** The sections it adds, in render order. */
  sections: string[]
  groups: RuleGroupOutput[]
}

/** A ready-made rule a configuration holds. */
export type AgentReadyRuleOutput = { slot: string; rule: string; value: string | null }

export type AgentRuleOutput = {
  id: number
  section: string
  text: string
  source: AgentRuleSource
  position: number
  createdAt: string
  updatedAt: string
}

export type AgentRoleOutput = Role & { id: number; createdAt: string; updatedAt: string }

/** A team of a configuration; without a lead or a member, it is left out of the files. */
export type AgentTeamOutput = DraftTeam & {
  id: number
  complete: boolean
  createdAt: string
  updatedAt: string
}

/** A workflow of a configuration, finished or not. */
export type AgentWorkflowOutput = Workflow & {
  id: number
  /** What keeps it out of the generated files; empty once it is finished. */
  problems: WorkflowProblem[]
  /** The roles, the teams and the tools it names that the configuration no longer holds: left out of its file. */
  missing: { nodeId: string; kind: 'role' | 'team' | 'tool'; slug: string }[]
  createdAt: string
  updatedAt: string
}

/** A workflow template of the account's, with the teams its steps name and the whole roles of both. */
export type WorkflowTemplateOutput = Omit<Workflow, 'slug'> & {
  id: number
  roles: Role[]
  teams: Team[]
  problems: WorkflowProblem[]
  createdAt: string
  updatedAt: string
}

/** A ready-made workflow (`GET /workflow-templates`). */
export type ReadyWorkflowTemplateOutput = {
  slug: string
  label: Localized
  hint: Localized
  /** The method it is inspired by, with the page it was read at; null for one of our own. */
  source: { name: string; url: string; verifiedOn: string } | null
  steps: number
  /** Its command checks are empty: the repository's are filled in once it is used. */
  graph: Workflow['graph']
  /** The ready-made roles its steps name. */
  roles: { slug: string; name: string }[]
}

/** A variable of a tool that has a value: never the value, its last characters only. */
export type AgentToolValueOutput = { name: string; hint: string; updatedAt: string }

/**
 * A tool of a configuration, with the variables that have a value (`values`); a required variable
 * missing from it keeps the server from starting through `coreloom-uml mcp run`.
 */
export type AgentToolOutput = AgentTool & {
  id: number
  /** For a tool of the catalog: the server's name in the MCP registry and the version attached. */
  registry: { name: string; version: string } | null
  values: AgentToolValueOutput[]
  createdAt: string
  updatedAt: string
}

/**
 * `GET /agent-configs/:id/generations/:generationId/tools/:slug/launch` (the CLI's
 * `coreloom-uml mcp run`, a key with the `secrets` ability only): the tool as that generation froze
 * it, and the values of its variables, by name. `missing` lists the required variables without a
 * value: the CLI starts nothing then.
 */
export type AgentToolLaunchOutput = {
  tool: AgentTool
  values: Record<string, string>
  missing: string[]
}

/** A ready-made role, without its mission. */
/** `GET /agent-configs/:id/roles/suggestions` (`suggestRoles`). */
export type RoleSuggestionsOutput = { suggestions: RoleSuggestion[] }

export type RolePresetOutput = {
  slug: string
  name: string
  description: string
  readOnly: boolean
  /** Where it was copied from; null for a role written in the catalog itself. */
  source: { repository: string; commit: string } | null
}

/** A skill a configuration holds. */
export type AgentHeldSkillOutput = {
  slug: string
  name: string
  description: { en: string; fr?: string }
  url: string
}

/** A configuration's own fields. */
export type AgentConfigOutput = {
  id: number
  /** The projects that follow it, in id order; none outside any project. */
  projects: { id: number; name: string }[]
  name: string
  targets: Target[]
  notes: string | null
  revision: number
  createdAt: string
  updatedAt: string
}

/** A generation without its files' content. */
export type AgentGenerationSummaryOutput = {
  id: number
  /** The project it was made for; null outside any. */
  projectId: number | null
  revision: number
  catalogVersion: string
  paths: string[]
  createdAt: string
}

/** A generation with its files: what the CLI writes into a repository. */
export type AgentGenerationOutput = AgentGenerationSummaryOutput & {
  /** The conventions it belongs to: what the CLI's manifest names once pulled by project. */
  agentConfigId: number
  files: AgentContextFile[]
  recommendations: Recommendation[]
  skills: AgentGenerationSkills & { held: string[] }
  /** The tools it was rendered for: where `pull` installs the held skills. */
  targets: Target[]
  /** What each target does with each role. */
  roles: AgentContextRole[]
  /** The tools it was rendered with, as it froze them; none for a generation stored before tools. */
  tools: AgentTool[]
}

/** `GET /agent-configs/:id/generations/:generationId/skill-files`: what `pull` installs. */
export type AgentGenerationSkillFilesOutput = {
  files: { slug: string; path: string; content: string }[]
}

/** A diagram with content of the architectures it reads from, which rule proposals can read. */
export type AgentDiagramOutput = {
  id: number
  title: string
  kind: DiagramKind
  /** The title of the architecture it belongs to. */
  architecture: string
  /** The name of the project of that architecture; null outside any. */
  project: string | null
}

/**
 * `POST /agent-configs/:id/imports`: nothing is stored, unless `conversation` was given: the
 * exchange is then stored in that assistant conversation and answered as `messages`.
 */
export type AgentImportOutput = {
  /** Ready-made rules to accept: each fits its group and is not held yet. */
  ready: (AgentReadyRuleOutput & { evidence: string })[]
  rules: { section: string; text: string }[]
  /** The end of the file was cut to fit what the model can read. */
  truncated: boolean
  /** Only with `conversation`: the request and the answer holding the proposals, as stored. */
  messages?: MessageOutput[]
}

/** `POST /agent-configs/:id/research`: nothing is stored. */
export type AgentResearchOutput = {
  /** What the model found, to hand to `POST …/imports` with `origin: 'research'`. */
  findings: string
  /** The pages the sandbox actually read, in order. */
  sources: { url: string; title: string | null }[]
}

/** `GET /agent-configs/:id/research`: the running research's steps, none when no research runs. */
export type AgentResearchProgressOutput = { steps: ResearchStep[] }

/** `GET /agent-configs/:id`: the configuration and everything it is rendered from. */
export type AgentConfigDetailOutput = AgentConfigOutput & {
  /** The sections one of the owner's own rules may go to, in render order. */
  ruleSections: string[]
  /** The ready-made rules it holds, in catalog order. */
  readyRules: AgentReadyRuleOutput[]
  /** In position order. */
  rules: AgentRuleOutput[]
  /** In id order. */
  roles: AgentRoleOutput[]
  /** In id order; none while `agent-teams` is off for the owner, nor a `head`. */
  teams: AgentTeamOutput[]
  /** The slug of the role the main session takes. */
  head: string | null
  /** In id order. */
  workflows: AgentWorkflowOutput[]
  /** In id order. */
  tools: AgentToolOutput[]
  /** The skills it holds (`pull` installs them), by name. */
  skills: AgentHeldSkillOutput[]
  /** The diagrams of all its projects with content, architecture by architecture. */
  diagrams: AgentDiagramOutput[]
}

/**
 * `POST /agent-configs/merge` while a conflict has no choice: what the sources cannot hold
 * together, each with the sources to choose from (sources holding the same thing are listed once).
 */
export type AgentMergeConflictsOutput = {
  /** A group whose rules cannot all be held: one source's rules are kept. */
  readyRules: {
    slot: string
    options: { sourceId: number; rules: { rule: string; value: string | null }[] }[]
  }[]
  /** Different roles with one slug: one source's role is kept. */
  roles: { slug: string; options: { sourceId: number; name: string; description: string }[] }[]
  /** Different teams with one slug, each described by its purpose and its agents: one source's team is kept. */
  teams: { slug: string; options: { sourceId: number; name: string; description: string }[] }[]
  /** Different workflows with one slug: one source's workflow is kept. */
  workflows: {
    slug: string
    options: { sourceId: number; name: string; description: string }[]
  }[]
}

/** Where the files of one project that follows the configuration stand. */
export type AgentConfigImpactOutput = {
  /** null for a configuration no project follows: its files are made outside any. */
  project: { id: number; name: string } | null
  latestGeneration: AgentGenerationSummaryOutput | null
  /** What regenerating now would change; null before the first generation. */
  impact: AgentConfigImpact | null
}

/** Shape returned by `GET /agent-configs`. */
export type AgentConfigsListOutput = Paginated<AgentConfigOutput>

/** Shape returned by `GET /agent-configs/:id/generations`. */
export type AgentGenerationsListOutput = Paginated<AgentGenerationSummaryOutput>
