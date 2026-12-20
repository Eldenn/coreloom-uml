/** How the server names itself to an MCP client. */
export const MCP_SERVER_NAME = 'coreloom-uml'
export const MCP_SERVER_VERSION = '1.0.0'

/** The tools a coding agent can call. All of them read but those of `WRITE_TOOLS`. */
export const McpTool = {
  ListProjects: 'list_projects',
  ListDiagrams: 'list_diagrams',
  GetDiagram: 'get_diagram',
  ListAgentConventions: 'list_agent_conventions',
  GetAgentConventions: 'get_agent_conventions',
  /** Behind the `code-maps` flag too. */
  GetCodeConformance: 'get_code_conformance',
  /** Behind the `code-maps` flag too. */
  ListUndocumentedProcesses: 'list_undocumented_processes',
  /** Behind the `design-records` flag too. */
  ListRequirements: 'list_requirements',
  /** Behind the `design-records` flag too. */
  ListDecisions: 'list_decisions',
  /** Behind the `design-records` flag and the token's `write` ability: stores a proposal. */
  ProposeDecision: 'propose_decision',
  /** Behind the `architecture-model` flag too. */
  GetModel: 'get_model',
  /** Behind the `architecture-model` flag too. */
  GetElement: 'get_element',
  /**
   * Behind the `architecture-model` and `architecture-agents` flags and the token's `write`
   * ability: stores a proposal of changes to the model.
   */
  ProposeArchitectureChange: 'propose_architecture_change',
  /** Behind the `architecture-model` and `architecture-agents` flags too. */
  ListArchitectureProposals: 'list_architecture_proposals',
  /** Behind `requirement-verdicts` (with `design-records` and `code-maps`) too. */
  ListRequirementStatus: 'list_requirement_status',
  /** Behind `requirement-verdicts` (with `design-records` and `code-maps`) too. */
  RequirementsForPaths: 'requirements_for_paths',
  /** Behind the `code-maps` and `code-graph` flags too. */
  ListProcesses: 'list_processes',
} as const
export type McpTool = (typeof McpTool)[keyof typeof McpTool]

/**
 * The tools only listed to an account with code maps turned on. Deprecated while
 * `requirement-verdicts` is on for the account: their descriptions say so and name the
 * replacement, and their results carry `deprecation` (`CONFORMANCE_DEPRECATION`).
 */
export const CODE_MAP_TOOLS: readonly McpTool[] = [
  McpTool.GetCodeConformance,
  McpTool.ListUndocumentedProcesses,
]

/**
 * The tools only listed to an account with `requirement-verdicts` on (`requirementVerdictsEnabled`:
 * with `design-records` and `code-maps`). They read the stored verdicts, never compute one.
 */
export const REQUIREMENT_TOOLS: readonly McpTool[] = [
  McpTool.ListRequirementStatus,
  McpTool.RequirementsForPaths,
]

/** Paths `requirements_for_paths` takes in one call. */
export const MCP_REQUIREMENT_PATHS_MAX = 50

/** The tools only listed to an account with the code graph turned on (`codeGraphRoutesEnabled`). */
export const CODE_GRAPH_TOOLS: readonly McpTool[] = [McpTool.ListProcesses]

/** Processes `list_processes` answers in one call: it counts the rest. */
export const MCP_PROCESSES_MAX = 200

/** The tools only listed to an account with requirements and decisions turned on. */
export const DESIGN_TOOLS: readonly McpTool[] = [McpTool.ListRequirements, McpTool.ListDecisions]

/**
 * The tools that write, only listed to a token with the `write` ability (and with the flags of
 * their domain: requirements and decisions, or the architecture agents). Each stores a proposal
 * for the owner to review, never applies it.
 */
export const WRITE_TOOLS: readonly McpTool[] = [
  McpTool.ProposeDecision,
  McpTool.ProposeArchitectureChange,
]

/** Projects, architectures or agent conventions listed by one call, newest first. */
export const MCP_LIST_MAX = 200

/** The tools only listed to an account with the architecture model turned on. */
export const MODEL_TOOLS: readonly McpTool[] = [McpTool.GetModel, McpTool.GetElement]

/** Elements, and relations, `get_model` answers in one call: it counts the rest. */
export const MCP_MODEL_MAX = 40

/**
 * The tools only listed to an account with the architecture model and the architecture agents
 * turned on (`proposalsEnabled`); `propose_architecture_change` also needs `write`.
 */
export const ARCHITECTURE_TOOLS: readonly McpTool[] = [
  McpTool.ProposeArchitectureChange,
  McpTool.ListArchitectureProposals,
]

/** How far back `list_architecture_proposals` reads the proposals that ended. */
export const MCP_PROPOSALS_SETTLED_DAYS = 30

/** Proposals `list_architecture_proposals` answers in one call, pending first: it counts the rest. */
export const MCP_PROPOSALS_MAX = 30

/**
 * Calls of `propose_architecture_change` an account makes for one project in a minute, refused
 * batches included, whatever the number of its tokens.
 */
export const MCP_PROPOSALS_PER_MINUTE = 10
