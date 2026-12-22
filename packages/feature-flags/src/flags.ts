// The flags the code checks. A flag is declared here once; the admin only edits its state.
// A key is never reused: a removed flag's stored state stays in the database, and a new flag with
// the same key would start from it.
import type { FeatureFlagState } from './evaluate.ts'

export const FeatureFlagKey = {
  LlmSubscriptionChatgpt: 'llm-subscription-chatgpt',
  LlmSubscriptionClaude: 'llm-subscription-claude',
  DiagramAssistant: 'diagram-assistant',
  McpServer: 'mcp-server',
  AgentRoles: 'agent-roles',
  CodeMaps: 'code-maps',
  WebResearch: 'web-research',
  AssistantActions: 'assistant-actions',
  AssistantRepository: 'assistant-repository',
  DesignRecords: 'design-records',
  ArchitectureModel: 'architecture-model',
  ConventionEvals: 'convention-evals',
  WebSearch: 'web-search',
  TechWatch: 'tech-watch',
  ComputedSkillAffinities: 'computed-skill-affinities',
  AgentTools: 'agent-tools',
  CodeGraph: 'code-graph',
  ArchitectureAgents: 'architecture-agents',
  AgentWorkflows: 'agent-workflows',
  AgentTeams: 'agent-teams',
  RequirementExtraction: 'requirement-extraction',
  RequirementVerdicts: 'requirement-verdicts',
  AgentGithub: 'agent-github',
} as const

export type FeatureFlagKey = (typeof FeatureFlagKey)[keyof typeof FeatureFlagKey]

export type FeatureFlagDeclaration = {
  key: FeatureFlagKey
  name: string
  description: string
  tags: string[]
  defaultState: FeatureFlagState
}

/** The instance is the only environment. */
export const FEATURE_FLAG_ENVIRONMENT = 'instance'

const OFF: FeatureFlagState = { enabled: false, rollout: 0, rules: [] }

export const FEATURE_FLAGS: readonly FeatureFlagDeclaration[] = [
  {
    key: FeatureFlagKey.LlmSubscriptionChatgpt,
    name: 'ChatGPT subscription sign-in',
    description: 'Lets people call the LLM with their ChatGPT subscription instead of an API key.',
    tags: ['llm'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.LlmSubscriptionClaude,
    name: 'Claude subscription sign-in',
    description: 'Lets people call the LLM with their Claude subscription through Claude Code.',
    tags: ['llm'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.DiagramAssistant,
    name: 'Workspace AI assistant',
    description: 'Lets people ask a model about an architecture and accept the views it proposes.',
    tags: ['llm'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.McpServer,
    name: 'MCP server',
    description:
      'Lets coding agents read projects, diagrams and agent conventions through MCP with an API key.',
    tags: ['agents'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.AgentRoles,
    name: 'Agent roles',
    description:
      'Roles in agent conventions: framed agents rendered per tool. Keep off until the CLI writes role files whole (it appends them again on a second pull).',
    tags: ['agents'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.CodeMaps,
    name: 'Code maps',
    description:
      'Lets people store maps of their code in a project and match its diagrams against them.',
    tags: ['code'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.WebResearch,
    name: 'Web research',
    description:
      'Lets people make agent conventions from web pages their own model reads in a sandbox. Needs E2B_API_KEY on the server.',
    tags: ['agents'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.AssistantActions,
    name: 'Assistant actions',
    description:
      'Lets the workspace assistant read projects, architectures and agent conventions, and propose changes the owner accepts one by one.',
    tags: ['llm'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.AssistantRepository,
    name: 'Assistant repository sandbox',
    description:
      "Lets the workspace assistant read a project's GitHub repository, cloned in a sandbox kept (paused) with the conversation, and run commands of its own there once the sandbox is cut off the network. Needs code maps and E2B_API_KEY on the server.",
    tags: ['code', 'llm'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.DesignRecords,
    name: 'Requirements and decisions',
    description:
      "Lets people record a project's requirements and architecture decisions, which the assistant reads before it draws.",
    tags: ['design', 'llm'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.ArchitectureModel,
    name: 'Architecture model',
    description:
      "Lets people keep one model of a project's people, systems, containers and components, and the relations between them, shared by its views.",
    tags: ['design'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.ConventionEvals,
    name: 'Convention tests',
    description:
      'Lets the owner of agent conventions test them against a coding agent in E2B sandboxes, paid with their own provider. Needs E2B_API_KEY on the server and the convention-evals worker.',
    tags: ['agents', 'llm'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.WebSearch,
    name: 'Web search',
    description:
      "Lets the research and the assistant search the web with the instance's search service.",
    tags: ['llm'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.TechWatch,
    name: 'Tech watch',
    description:
      'Shows the Watch page: articles from the RSS feeds and the web searches the admin picks, tagged by topic, which the assistant reads too.',
    tags: ['watch'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.ComputedSkillAffinities,
    name: 'Computed skill affinities',
    description:
      'Suggests skills to agent conventions from the similarity of their texts with the rules held, and no longer from a shared tag alone.',
    tags: ['skills'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.AgentTools,
    name: 'Agent tools',
    description:
      "Tools in agent conventions: MCP servers and HTTP APIs written into each coding tool's settings, with the values they need stored encrypted. Keep off until the CLI starts servers with `coreloom-uml mcp run`.",
    tags: ['agents'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.CodeGraph,
    name: 'Code graph',
    description:
      'Reads routes, tables, models, validators, jobs and outside services from the code when a map is imported from GitHub (our extractor, in the import sandbox), besides the structure graphify reads.',
    tags: ['code'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.ArchitectureAgents,
    name: 'Architecture agents',
    description:
      "Outbound webhooks of a project: signed calls to the owner's own URLs when a coding agent proposes a decision or the owner reviews one. Needs WEBHOOK_SECRETS_ENCRYPTION_KEYS in production.",
    tags: ['agents'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.AgentWorkflows,
    name: 'Agent workflows',
    description:
      'Workflows in agent conventions: the steps coding agents follow for a kind of work, drawn as a graph and generated as a skill.',
    tags: ['agents'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.AgentTeams,
    name: 'Agent teams',
    description:
      'Teams in agent conventions: agents grouped under a lead that starts them, and workflow steps given to a team. Needs the agent roles.',
    tags: ['agents'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.RequirementExtraction,
    name: 'Requirements from a document',
    description:
      'Lets the owner of a project have their own model propose requirements from a document they upload (Markdown or PDF), to accept one by one. Needs Requirements and decisions on too.',
    tags: ['design', 'llm'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.RequirementVerdicts,
    name: 'Requirement verdicts',
    description:
      "Links a project's requirements to the parts of its code graph that implement them (proposed by the owner's own model from the graph's structure, confirmed by the owner), and verdicts read in the source. Needs Requirements and decisions and Code maps on too.",
    tags: ['design', 'code', 'llm'],
    defaultState: OFF,
  },
  {
    key: FeatureFlagKey.AgentGithub,
    name: 'GitHub for agents',
    description:
      'Lets people connect GitHub so that their coding agents act there in their name, one repository per key; their GitHub authorization is stored encrypted. Needs Agent tools on too, and AGENT_SECRETS_ENCRYPTION_KEYS in production.',
    tags: ['agents'],
    defaultState: OFF,
  },
]

const KEYS: ReadonlySet<string> = new Set(Object.values(FeatureFlagKey))

export function isFeatureFlagKey(key: string): key is FeatureFlagKey {
  return KEYS.has(key)
}
