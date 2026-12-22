import {
  MARKER_PREFIX,
  PackageRegistry,
  RIGHTS,
  ROLE_DESCRIPTION_MAX_LENGTH,
  ROLE_LINE_MAX_LENGTH,
  ROLE_LIST_MAX,
  ROLE_MISSION_MAX_LENGTH,
  ROLE_NAME_MAX_LENGTH,
  ROLE_SLUG,
  ROLE_SLUG_MAX_LENGTH,
  RULE_VALUE_MAX_LENGTH,
  TEAM_LIMITS,
  TeamMode,
  TOOL_INSTRUCTIONS_MAX_LENGTH,
  TOOL_LIST_MAX,
  TOOL_NAME_MAX_LENGTH,
  TOOL_SLUG,
  TOOL_SLUG_MAX_LENGTH,
  TOOLS_MAX,
  ToolKind,
  WORKFLOW_LIMITS,
} from '@coreloom-uml/catalog'
import { IMPORT_ORIGINS } from '@coreloom-uml/llm'
import vine from '@vinejs/vine'
import type { FieldContext } from '@vinejs/vine/types'
import {
  AGENT_CATALOG_ID_MAX_LENGTH,
  AGENT_CONFIG_NAME_MAX_LENGTH,
  AGENT_IMPORT_MAX_LENGTH,
  AGENT_MERGE_CHOICES_MAX,
  AGENT_MERGE_SOURCES_MAX,
  AGENT_NOTES_MAX_LENGTH,
  AGENT_PROPOSAL_DIAGRAMS_MAX,
  AGENT_PROPOSAL_FEEDBACK_MAX_LENGTH,
  AGENT_PROPOSAL_SOURCES,
  AGENT_READY_RULES_PER_GROUP_MAX,
  AGENT_RULE_SOURCES,
  AGENT_RULE_TEXT_MAX_LENGTH,
  AGENT_SKILL_SLUG_MAX_LENGTH,
  AGENT_SKILLS_MAX,
  AgentProposalSource,
  TARGETS,
} from '#app/agent-configs/constants/agent-config'
import { AGENT_TOOL_VALUE_MAX_LENGTH } from '#app/agent-configs/constants/agent-tools'
import {
  PROPOSAL_SOURCE_TITLE_MAX_LENGTH,
  PROPOSAL_SOURCE_URL_MAX_LENGTH,
  PROPOSAL_SOURCES_MAX,
} from '#app/assistant/constants/assistant'
import { llmCallFields } from '#app/llm/validators/llm-input'
import { RESEARCH_REQUEST_MAX_LENGTH } from '#app/research/constants/research'
import { isWebUrl } from '#app/research/services/page-text'

/** No input may contain a managed-block marker: it could open or close a block in a file. */
export const withoutMarkers = vine.createRule(
  (value: unknown, _options: undefined, field: FieldContext) => {
    if (typeof value === 'string' && value.includes(MARKER_PREFIX)) {
      field.report(
        `The {{ field }} field cannot contain "${MARKER_PREFIX}"`,
        'withoutMarkers',
        field,
      )
    }
  },
)

/** An http(s) address, as a web research reads them. */
const webUrl = vine.createRule((value: unknown, _options: undefined, field: FieldContext) => {
  if (typeof value === 'string' && !isWebUrl(value)) {
    field.report('The {{ field }} field must be an http(s) address', 'webUrl', field)
  }
})

export const catalogId = () =>
  vine.string().trim().minLength(1).maxLength(AGENT_CATALOG_ID_MAX_LENGTH)

export const nameInput = () =>
  vine.string().trim().minLength(1).maxLength(AGENT_CONFIG_NAME_MAX_LENGTH).use(withoutMarkers())
const projectIdInput = () => vine.number().withoutDecimals().min(1)
export const targetsInput = () =>
  vine.array(vine.enum(TARGETS)).minLength(1).maxLength(TARGETS.length).distinct()
export const notesInput = () =>
  vine.string().maxLength(AGENT_NOTES_MAX_LENGTH).use(withoutMarkers()).nullable()

/**
 * `POST /agent-configs`: in `projectId` (one of the caller's projects, which follows no
 * configuration yet), or outside any project when it is omitted or null.
 */
export const createAgentConfigInput = vine.create(
  vine.object({
    name: nameInput(),
    projectId: projectIdInput().nullable().optional(),
    targets: targetsInput(),
    notes: notesInput().optional(),
  }),
)

/**
 * `PATCH /agent-configs/:id`: omitted fields are left as is. The projects that follow it change
 * with `PUT /projects/:id/agent-config`.
 */
export const updateAgentConfigInput = vine.create(
  vine.object({
    name: nameInput().optional(),
    targets: targetsInput().optional(),
    notes: notesInput().optional(),
  }),
)

/** `PUT /projects/:id/agent-config`: the conventions the project follows from now on, or none. */
export const setProjectAgentConfigInput = vine.create(
  vine.object({ agentConfigId: projectIdInput().nullable() }),
)

/**
 * `POST /agent-configs/merge`: the caller's configurations to merge, in order, and the new one's
 * name. `choices` settles the conflicts a first call answered: for a group of ready-made rules
 * (`slot`), a role, a team or a workflow (`slug`), the source whose version is kept.
 */
export const mergeAgentConfigsInput = vine.create(
  vine.object({
    name: nameInput(),
    sourceIds: vine
      .array(projectIdInput())
      .minLength(2)
      .maxLength(AGENT_MERGE_SOURCES_MAX)
      .distinct(),
    choices: vine
      .object({
        readyRules: vine
          .array(vine.object({ slot: catalogId(), sourceId: projectIdInput() }))
          .maxLength(AGENT_MERGE_CHOICES_MAX)
          .optional(),
        roles: vine
          .array(
            vine.object({
              slug: vine.string().trim().minLength(1).maxLength(ROLE_SLUG_MAX_LENGTH),
              sourceId: projectIdInput(),
            }),
          )
          .maxLength(AGENT_MERGE_CHOICES_MAX)
          .optional(),
        teams: vine
          .array(
            vine.object({
              slug: vine.string().trim().minLength(1).maxLength(TEAM_LIMITS.slug),
              sourceId: projectIdInput(),
            }),
          )
          .maxLength(AGENT_MERGE_CHOICES_MAX)
          .optional(),
        workflows: vine
          .array(
            vine.object({
              slug: vine.string().trim().minLength(1).maxLength(WORKFLOW_LIMITS.slug),
              sourceId: projectIdInput(),
            }),
          )
          .maxLength(AGENT_MERGE_CHOICES_MAX)
          .optional(),
      })
      .optional(),
  }),
)

/** `GET /agent-configs` query params. */
export const listAgentConfigsInput = vine.create(
  vine.object({
    page: vine.number().withoutDecimals().min(1).optional(),
    perPage: vine.number().withoutDecimals().min(1).optional(),
    projectId: projectIdInput().optional(),
    search: vine.string().trim().maxLength(AGENT_CONFIG_NAME_MAX_LENGTH).optional(),
  }),
)

/**
 * `PUT /agent-configs/:id/ready-rules/:slot`: the rules held in that group, all of them (an
 * empty list removes them). The controller checks them against the group (`acceptedProblem`).
 */
export const updateAgentReadyRulesInput = vine.create(
  vine.object({
    rules: vine
      .array(
        vine.object({
          rule: catalogId(),
          /** The text of a rule that takes one. */
          value: vine
            .string()
            .trim()
            .maxLength(RULE_VALUE_MAX_LENGTH)
            .use(withoutMarkers())
            .nullable()
            .optional(),
        }),
      )
      .maxLength(AGENT_READY_RULES_PER_GROUP_MAX),
  }),
)

export const ruleText = () =>
  vine.string().trim().minLength(1).maxLength(AGENT_RULE_TEXT_MAX_LENGTH).use(withoutMarkers())

/** `POST /agent-configs/:id/rules` */
export const createAgentRuleInput = vine.create(
  vine.object({
    section: catalogId(),
    text: ruleText(),
    source: vine.enum(AGENT_RULE_SOURCES).optional(),
  }),
)

/** `PATCH /agent-configs/:id/rules/:ruleId`: omitted fields are left as is. */
export const updateAgentRuleInput = vine.create(
  vine.object({
    section: catalogId().optional(),
    text: ruleText().optional(),
    /** The rule's new place among the configuration's rules, from 0 (clamped to the end). */
    position: vine.number().withoutDecimals().min(0).optional(),
  }),
)

/** `POST /agent-configs/:id/roles` with `preset`: a copy of the catalog's ready-made role. */
export const createAgentRoleFromPresetInput = vine.create(vine.object({ preset: catalogId() }))

const roleLine = () =>
  vine.string().trim().minLength(1).maxLength(ROLE_LINE_MAX_LENGTH).use(withoutMarkers())
const roleLines = () => vine.array(roleLine()).maxLength(ROLE_LIST_MAX)

/**
 * A role's fields: shape, lengths and markers only. The controller checks the whole role
 * against the catalog's `roleSchema` (folders, rights that need another), a 422 otherwise.
 */
export const roleFields = () => ({
  slug: vine.string().trim().maxLength(ROLE_SLUG_MAX_LENGTH).regex(ROLE_SLUG),
  name: vine.string().trim().minLength(1).maxLength(ROLE_NAME_MAX_LENGTH).use(withoutMarkers()),
  description: vine
    .string()
    .trim()
    .minLength(1)
    .maxLength(ROLE_DESCRIPTION_MAX_LENGTH)
    .use(withoutMarkers()),
  mission: vine.string().minLength(1).maxLength(ROLE_MISSION_MAX_LENGTH).use(withoutMarkers()),
  rights: vine.array(vine.enum(RIGHTS)).maxLength(RIGHTS.length),
  scope: roleLines().optional(),
  forbidden: roleLines().optional(),
  done: vine
    .object({ commands: roleLines().optional(), text: roleLine().nullable().optional() })
    .optional(),
  escalation: roleLine().nullable().optional(),
  /** Slugs of the configuration's tools; `null` (the default) means all of them. */
  tools: vine
    .array(vine.string().trim().maxLength(TOOL_SLUG_MAX_LENGTH).regex(TOOL_SLUG))
    .maxLength(TOOLS_MAX)
    .nullable()
    .optional(),
})

/** `POST /agent-configs/:id/roles` without `preset`: a role written by the owner. */
export const createAgentRoleInput = vine.create(vine.object(roleFields()))

/** `PATCH /agent-configs/:id/roles/:roleId`: omitted fields are left as is. */
export const updateAgentRoleInput = (() => {
  const { slug, name, description, mission, rights, ...optional } = roleFields()
  return vine.create(
    vine.object({
      slug: slug.optional(),
      name: name.optional(),
      description: description.optional(),
      mission: mission.optional(),
      rights: rights.optional(),
      ...optional,
    }),
  )
})()

export const roleSlug = () => vine.string().trim().maxLength(ROLE_SLUG_MAX_LENGTH).regex(ROLE_SLUG)

export const teamSlug = () => vine.string().trim().maxLength(TEAM_LIMITS.slug).regex(ROLE_SLUG)

/**
 * A team's fields: shape, lengths and markers only. The service checks the whole team, then the
 * teams together, with the catalog, a 422 otherwise.
 */
export const teamFields = () => ({
  name: vine.string().trim().minLength(1).maxLength(TEAM_LIMITS.name).use(withoutMarkers()),
  purpose: vine.string().trim().minLength(1).maxLength(TEAM_LIMITS.purpose).use(withoutMarkers()),
  mode: vine.enum(Object.values(TeamMode)),
  lead: roleSlug(),
  members: vine.array(roleSlug()).maxLength(TEAM_LIMITS.members),
})

/** `POST /agent-configs/:id/teams`; agents are named by their slugs. */
export const createAgentTeamInput = vine.create(vine.object(teamFields()))

/** `PATCH /agent-configs/:id/teams/:teamId`: omitted fields are left as is. */
export const updateAgentTeamInput = (() => {
  const { name, purpose, mode, lead, members } = teamFields()
  return vine.create(
    vine.object({
      name: name.optional(),
      purpose: purpose.optional(),
      mode: mode.optional(),
      lead: lead.optional(),
      members: members.optional(),
    }),
  )
})()

/** `PUT /agent-configs/:id/head`: the role the main session takes, null for none. */
export const updateAgentHeadInput = vine.create(vine.object({ role: roleSlug().nullable() }))

/**
 * `POST /agent-configs/:id/workflows` with `template`: a ready-made workflow, and `withRoles` the
 * ready-made roles its steps name, for those the configuration does not have.
 */
export const createAgentWorkflowFromTemplateInput = vine.create(
  vine.object({ template: catalogId(), withRoles: vine.boolean().optional() }),
)

/** `POST /agent-configs/:id/workflows` with `templateId`: a template of the caller's. */
export const createAgentWorkflowFromOwnTemplateInput = vine.create(
  vine.object({ templateId: projectIdInput(), withRoles: vine.boolean().optional() }),
)

/**
 * A workflow's fields: names and lengths only. The service checks the whole workflow, its graph
 * included, against the catalog's `workflowSchema`, a 422 otherwise.
 */
export const workflowFields = () => ({
  slug: vine.string().trim().maxLength(WORKFLOW_LIMITS.slug).regex(ROLE_SLUG),
  name: vine.string().trim().minLength(1).maxLength(WORKFLOW_LIMITS.name).use(withoutMarkers()),
  description: vine
    .string()
    .trim()
    .minLength(1)
    .maxLength(WORKFLOW_LIMITS.description)
    .use(withoutMarkers()),
  graph: vine.object({}).allowUnknownProperties(),
})

/** `POST /agent-configs/:id/workflows` without `template`: a workflow drawn by the owner. */
export const createAgentWorkflowInput = vine.create(vine.object(workflowFields()))

/** `PATCH /agent-configs/:id/workflows/:workflowId`: omitted fields are left as is. */
export const updateAgentWorkflowInput = (() => {
  const { slug, name, description, graph } = workflowFields()
  return vine.create(
    vine.object({
      slug: slug.optional(),
      name: name.optional(),
      description: description.optional(),
      graph: graph.optional(),
    }),
  )
})()

/** `POST /workflow-templates` from a workflow of the caller's. */
export const createWorkflowTemplateFromWorkflowInput = vine.create(
  vine.object({ workflowId: projectIdInput() }),
)
/** `POST /workflow-templates` from a ready-made one, by its slug. */
export const createWorkflowTemplateFromBuiltinInput = vine.create(
  vine.object({ builtin: catalogId() }),
)
/** `POST /workflow-templates` from another template of the caller's. */
export const createWorkflowTemplateFromTemplateInput = vine.create(
  vine.object({ templateId: projectIdInput() }),
)
/** `POST /workflow-templates` drawn from nothing. */
export const createWorkflowTemplateInput = (() => {
  const { name, description, graph } = workflowFields()
  return vine.create(vine.object({ name, description, graph }))
})()
/** `PATCH /workflow-templates/:id`: omitted fields are left as is. */
export const updateWorkflowTemplateInput = (() => {
  const { name, description, graph } = workflowFields()
  return vine.create(
    vine.object({
      name: name.optional(),
      description: description.optional(),
      graph: graph.optional(),
    }),
  )
})()

/** `POST /agent-configs/:id/tools` with a built-in tool, by its slug. */
export const createAgentToolFromBuiltinInput = vine.create(vine.object({ builtin: catalogId() }))

/**
 * `POST /agent-configs/:id/tools` with a tool of the catalog (`GET /tools`), by its id: its newest
 * approved version, under its own slug unless `slug` names another.
 */
export const createAgentToolFromCatalogInput = vine.create(
  vine.object({
    catalogTool: vine.number().withoutDecimals().min(1),
    slug: vine.string().trim().maxLength(TOOL_SLUG_MAX_LENGTH).optional(),
  }),
)

const toolText = (max: number) => vine.string().maxLength(max).use(withoutMarkers())

/**
 * A tool's fields: shape and lengths only. The service keeps those of the tool's kind and checks
 * the whole tool against the catalog's `agentToolSchema` (URLs, exact versions, variables named by
 * the headers), a 422 otherwise.
 */
export const toolFields = () => ({
  slug: vine.string().trim().maxLength(TOOL_SLUG_MAX_LENGTH),
  name: toolText(TOOL_NAME_MAX_LENGTH),
  instructions: toolText(TOOL_INSTRUCTIONS_MAX_LENGTH).nullable().optional(),
  env: vine
    .array(
      vine.object({
        name: vine.string().maxLength(100),
        description: toolText(TOOL_INSTRUCTIONS_MAX_LENGTH).nullable(),
        required: vine.boolean(),
      }),
    )
    .maxLength(TOOL_LIST_MAX)
    .optional(),
  headers: vine
    .array(
      vine.object({
        name: vine.string().maxLength(100),
        env: vine.string().maxLength(100),
        /** Left out for none: VineJS reads an empty string as missing. */
        prefix: vine.string().maxLength(50).optional(),
      }),
    )
    .maxLength(TOOL_LIST_MAX)
    .optional(),
  package: vine
    .object({
      registryType: vine.enum(Object.values(PackageRegistry)),
      identifier: vine.string().maxLength(200),
      version: vine.string().maxLength(100),
    })
    .nullable()
    .optional(),
  command: vine.string().maxLength(200).nullable().optional(),
  args: vine.array(toolText(500)).maxLength(TOOL_LIST_MAX).optional(),
  url: vine.string().maxLength(2000).nullable().optional(),
  openapiUrl: vine.string().maxLength(2000).nullable().optional(),
})

/** The kinds the owner types: a command line tool is only ever a built-in one. */
const TYPED_TOOL_KINDS = [ToolKind.McpStdio, ToolKind.McpHttp, ToolKind.Api] as const

/**
 * `POST /agent-configs/:id/tools` with a tool the owner typed (always `custom`). The tool sits
 * under `tool`: a top-level `headers` key would be read as the request's own headers.
 */
export const createAgentToolInput = vine.create(
  vine.object({ tool: vine.object({ kind: vine.enum(TYPED_TOOL_KINDS), ...toolFields() }) }),
)

/** `PATCH /agent-configs/:id/tools/:toolId`: omitted fields are left as is; never the kind. */
export const updateAgentToolInput = (() => {
  const { slug, name, ...optional } = toolFields()
  return vine.create(
    vine.object({
      tool: vine.object({ slug: slug.optional(), name: name.optional(), ...optional }),
    }),
  )
})()

/** `PUT /agent-configs/:id/tools/:toolId/values/:name`: one variable's value, never shown again. */
export const agentToolValueInput = vine.create(
  vine.object({ value: vine.string().minLength(1).maxLength(AGENT_TOOL_VALUE_MAX_LENGTH) }),
)

/**
 * `POST /agent-configs/:id/proposals`: the user's provider, and what the model reads (`from`):
 * its diagrams (all of them when `diagramIds` is omitted, in the given order otherwise), or the
 * review `feedback` the owner pasted (required with `from: 'feedback'`, never stored).
 */
export const agentProposalsInput = vine.create(
  vine.object({
    ...llmCallFields(),
    from: vine.enum(AGENT_PROPOSAL_SOURCES),
    diagramIds: vine
      .array(vine.number().withoutDecimals().min(1))
      .minLength(1)
      .maxLength(AGENT_PROPOSAL_DIAGRAMS_MAX)
      .distinct()
      .optional(),
    feedback: vine
      .string()
      .trim()
      .minLength(1)
      .maxLength(AGENT_PROPOSAL_FEEDBACK_MAX_LENGTH)
      .optional()
      .requiredWhen('from', '=', AgentProposalSource.Feedback),
  }),
)

/**
 * `POST /agent-configs/:id/imports`: the user's provider and the file to read. The file
 * may hold a managed block (its markers included): it is left out before the model reads it.
 */
export const agentImportInput = vine.create(
  vine.object({
    ...llmCallFields(),
    content: vine.string().trim().minLength(1).maxLength(AGENT_IMPORT_MAX_LENGTH),
    /** `research` when the text is the findings of a web research rather than the owner's file. */
    origin: vine.enum(IMPORT_ORIGINS).optional(),
    /**
     * With `origin: 'research'` only: the assistant conversation the research was asked in. The
     * request and the proposals are then stored there, with the pages the research read.
     */
    conversation: vine
      .object({
        id: vine.number().withoutDecimals().positive(),
        request: vine.string().trim().minLength(1).maxLength(RESEARCH_REQUEST_MAX_LENGTH),
        sources: vine
          .array(
            vine.object({
              url: vine.string().maxLength(PROPOSAL_SOURCE_URL_MAX_LENGTH).use(webUrl()),
              title: vine.string().maxLength(PROPOSAL_SOURCE_TITLE_MAX_LENGTH).nullable(),
            }),
          )
          .maxLength(PROPOSAL_SOURCES_MAX),
      })
      .optional(),
  }),
)

/**
 * `POST /agent-configs/:id/research`: the user's provider and what to look for, usually with the
 * URLs to read (never stored or logged).
 */
export const agentResearchInput = vine.create(
  vine.object({
    ...llmCallFields(),
    request: vine.string().trim().minLength(1).maxLength(RESEARCH_REQUEST_MAX_LENGTH),
  }),
)

/** `GET /agent-configs/:id/generations` query params. */
export const listAgentGenerationsInput = vine.create(
  vine.object({
    /** Only those made for this project. */
    projectId: projectIdInput().optional(),
    page: vine.number().withoutDecimals().min(1).optional(),
    perPage: vine.number().withoutDecimals().min(1).optional(),
  }),
)

/**
 * `PUT /agent-configs/:id/skills`: the slugs of every skill it holds (an empty list removes them
 * all). A skill added must have an approved copy (`replaceAgentSkills`).
 */
export const updateAgentSkillsInput = vine.create(
  vine.object({
    skills: vine
      .array(vine.string().trim().minLength(1).maxLength(AGENT_SKILL_SLUG_MAX_LENGTH))
      .maxLength(AGENT_SKILLS_MAX)
      .distinct(),
  }),
)
