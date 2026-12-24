import { RULE_VALUE_MAX_LENGTH, TEAM_LIMITS } from '@coreloom-uml/catalog'
import vine from '@vinejs/vine'
import type { Infer } from '@vinejs/vine/types'
import {
  AGENT_ROLES_MAX,
  AGENT_RULE_SOURCES,
  AGENT_RULES_MAX,
  AGENT_SKILL_SLUG_MAX_LENGTH,
  AGENT_SKILLS_MAX,
  AGENT_WORKFLOWS_MAX,
  WORKFLOW_TEMPLATES_MAX,
} from '#app/agent-configs/constants/agent-config'
import {
  nameInput as agentConfigNameInput,
  catalogId,
  notesInput,
  roleFields,
  roleSlug,
  ruleText,
  targetsInput,
  teamFields,
  teamSlug,
  withoutMarkers,
  workflowFields,
} from '#app/agent-configs/validators/agent-configs-input'
import {
  descriptionInput as architectureDescriptionInput,
  titleInput as architectureTitleInput,
} from '#app/architectures/validators/architectures-input'
import { POINTED_LABEL_MAX_LENGTH, POINTED_TYPES } from '#app/assistant/constants/assistant'
import { CODE_MAP_LIMITS, DIAGRAM_CODE_LINK_STATUSES } from '#app/code-maps/constants/code-map'
import {
  DECISION_LIMITS,
  DECISION_ORIGINS,
  DECISION_STATUSES,
} from '#app/decisions/constants/decision'
import {
  chosenInput,
  titleInput as decisionTitleInput,
  optionsInput,
  textInput,
} from '#app/decisions/validators/decisions-input'
import { DIAGRAM_FORMATS, DIAGRAM_KINDS } from '#app/diagrams/constants/diagram'
import { titleInput as diagramTitleInput } from '#app/diagrams/validators/diagrams-input'
import {
  MILESTONE_NAME_MAX_LENGTH,
  MILESTONES_PER_ARCHITECTURE_MAX,
} from '#app/milestones/constants/milestone'
import {
  descriptionInput as projectDescriptionInput,
  nameInput as projectNameInput,
} from '#app/projects/validators/projects-input'
import {
  REQUIREMENT_LINK_DECISIONS,
  REQUIREMENT_LINK_LIMITS,
  RequirementLinkOrigin,
} from '#app/requirement-verdicts/constants/requirement-code-links'
import { REQUIREMENT_LIMITS } from '#app/requirements/constants/requirement'
import {
  categoryInput,
  measureInput,
  priorityInput,
  statementInput,
} from '#app/requirements/validators/requirements-input'
import {
  TRANSFER_FORMAT,
  TRANSFER_LIMITS,
  TRANSFER_UPLOAD_EXTENSIONS,
  TRANSFER_VERSION,
} from '#app/transfers/constants/transfer'
import { modelBundle } from '#app/transfers/validators/transfers-model-input'

const idInput = () => vine.number().withoutDecimals().min(1)
const idsInput = () => vine.array(idInput()).maxLength(TRANSFER_LIMITS.items).distinct()
/**
 * A reference inside the file: the id the row had where it was exported. It only ties the parts
 * of one file together (a decision to its requirements and views, a milestone to its views).
 */
const refInput = idInput

/**
 * `POST /exports`: what goes in the file. A project comes whole, with the conventions it follows. Architectures and agent
 * conventions named here come by themselves, whatever their project; left out, all those outside
 * any project come. Workflow templates are the account's own. An empty list is none.
 */
export const exportInput = vine.create(
  vine.object({
    projectIds: idsInput().optional(),
    architectureIds: idsInput().optional(),
    agentConfigIds: idsInput().optional(),
    workflowTemplateIds: idsInput().optional(),
  }),
)

/** `POST /imports`, a multipart form: `file` is an export file. */
export const importInput = vine.create(
  vine.object({
    file: vine.file({
      size: TRANSFER_LIMITS.uploadSize,
      extnames: [...TRANSFER_UPLOAD_EXTENSIONS],
    }),
  }),
)

/** A view: the shape of `content` is checked by `checkDiagramValue`, like any save. */
const viewFields = () => ({
  /** Null for a view a milestone keeps that was deleted since. */
  ref: refInput().nullable(),
  title: diagramTitleInput(),
  kind: vine.enum(DIAGRAM_KINDS),
  format: vine.enum(DIAGRAM_FORMATS),
  content: vine.any().nullable(),
})

const codeKeyInput = () => vine.string().minLength(1).maxLength(CODE_MAP_LIMITS.codeKey)

/**
 * A view of an architecture, with its links to code; absent when it has none, or while `code-maps`
 * was off. One listed twice is refused by the import (`duplicateLink`): `distinct` joins the two
 * fields with `_`, which either may hold.
 */
const linkedView = () =>
  vine.object({
    ...viewFields(),
    codeLinks: vine
      .array(
        vine.object({
          elementId: vine.string().minLength(1).maxLength(CODE_MAP_LIMITS.elementId),
          codeKey: codeKeyInput(),
          status: vine.enum(DIAGRAM_CODE_LINK_STATUSES),
        }),
      )
      .maxLength(CODE_MAP_LIMITS.linksPerDiagram)
      .optional(),
  })

const architectureBundle = () =>
  vine.object({
    title: architectureTitleInput(),
    description: architectureDescriptionInput(),
    /** Its views were linked to its project's architecture model; absent otherwise. */
    modelLinked: vine.boolean().optional(),
    /** In display order. */
    diagrams: vine.array(linkedView()).maxLength(TRANSFER_LIMITS.diagramsPerArchitecture),
    /** Oldest first. */
    milestones: vine
      .array(
        vine.object({
          name: vine.string().trim().minLength(1).maxLength(MILESTONE_NAME_MAX_LENGTH),
          /** ISO 8601. */
          createdAt: vine.string().maxLength(40),
          diagrams: vine
            .array(vine.object(viewFields()))
            .maxLength(TRANSFER_LIMITS.diagramsPerArchitecture),
          /** The project's model it kept, in the form of a project's `model`; absent otherwise. */
          model: modelBundle().optional(),
        }),
      )
      .maxLength(MILESTONES_PER_ARCHITECTURE_MAX),
  })

/** A team travels as it is stored: without its lead, it is incomplete. */
const teamBundle = () => {
  const { lead, ...fields } = teamFields()
  return vine.object({ slug: teamSlug(), ...fields, lead: lead.nullable() })
}

/** A role travels with its `source`; its shape only, `roleSchema` then checks it. */
const roleBundle = () => vine.object({ ...roleFields(), source: vine.any().nullable() })

const agentConfigBundle = () =>
  vine.object({
    /** What the projects that follow it name; absent from a file made before that. */
    ref: refInput().optional(),
    name: agentConfigNameInput(),
    targets: targetsInput(),
    notes: notesInput(),
    readyRules: vine
      .array(
        vine.object({
          slot: catalogId(),
          rule: catalogId(),
          value: vine
            .string()
            .trim()
            .maxLength(RULE_VALUE_MAX_LENGTH)
            .use(withoutMarkers())
            .nullable(),
        }),
      )
      .maxLength(TRANSFER_LIMITS.readyRules),
    /** In order. */
    rules: vine
      .array(
        vine.object({
          section: catalogId(),
          text: ruleText(),
          source: vine.enum(AGENT_RULE_SOURCES),
        }),
      )
      .maxLength(AGENT_RULES_MAX),
    /** Shape, lengths and markers only: each role is then checked with the catalog's `roleSchema`. */
    roles: vine.array(roleBundle()).maxLength(AGENT_ROLES_MAX),
    /**
     * Their agents are roles of this configuration; checked together with the catalog's
     * `organisationProblem`. Absent from a file exported before teams existed, or while
     * `agent-teams` was off.
     */
    teams: vine.array(teamBundle()).maxLength(TEAM_LIMITS.perConfig).optional(),
    /** The slug of the role the main session takes. */
    head: roleSlug().nullable().optional(),
    /**
     * Each is then checked with the catalog's `workflowSchema`; absent from a file exported before
     * workflows existed, or while `agent-workflows` was off.
     */
    workflows: vine.array(vine.object(workflowFields())).maxLength(AGENT_WORKFLOWS_MAX).optional(),
    /** Slugs of the instance's catalog: one the importing instance cannot install is left out. */
    skills: vine
      .array(vine.string().trim().minLength(1).maxLength(AGENT_SKILL_SLUG_MAX_LENGTH))
      .maxLength(AGENT_SKILLS_MAX)
      .distinct(),
  })

/**
 * A workflow template of the account, with the roles and the complete teams its steps name; no
 * slug. The import checks the whole of it with the catalog.
 */
const workflowTemplateBundle = () => {
  const { slug: _slug, ...fields } = workflowFields()
  return vine.object({
    ...fields,
    roles: vine.array(roleBundle()).maxLength(AGENT_ROLES_MAX),
    teams: vine
      .array(vine.object({ slug: teamSlug(), ...teamFields() }))
      .maxLength(TEAM_LIMITS.perConfig),
  })
}

const refsInput = () => vine.array(refInput()).maxLength(DECISION_LIMITS.links).distinct()

const projectBundle = () =>
  vine.object({
    name: projectNameInput(),
    description: projectDescriptionInput(),
    architectures: vine
      .array(architectureBundle())
      .maxLength(TRANSFER_LIMITS.architecturesPerProject),
    /** The `ref` of the agent conventions it follows, among the file's `agentConfigs`. */
    agentConfigRef: refInput().nullable().optional(),
    /** Its conventions themselves: only in a file made before projects could share them. */
    agentConfig: agentConfigBundle().nullable().optional(),
    requirements: vine
      .array(
        vine.object({
          ref: refInput(),
          category: categoryInput(),
          priority: priorityInput(),
          statement: statementInput(),
          measure: measureInput(),
          /**
           * What the owner decided about its links to code, never a proposal still waiting; absent
           * when there is none, or while `requirement-verdicts` was off.
           */
          codeLinks: vine
            .array(
              vine.object({
                codeKey: codeKeyInput(),
                state: vine.enum(REQUIREMENT_LINK_DECISIONS),
                origin: vine.enum(Object.values(RequirementLinkOrigin)),
              }),
            )
            .maxLength(REQUIREMENT_LINK_LIMITS.storedPerRequirement)
            .distinct('codeKey')
            .optional(),
        }),
      )
      .maxLength(REQUIREMENT_LIMITS.perProject),
    decisions: vine
      .array(
        vine.object({
          ref: refInput(),
          title: decisionTitleInput(),
          context: textInput(),
          options: optionsInput(),
          chosen: chosenInput(),
          consequences: textInput(),
          status: vine.enum(DECISION_STATUSES),
          origin: vine.enum(DECISION_ORIGINS),
          supersededByRef: refInput().nullable(),
          supersedesRef: refInput().nullable(),
          requirementRefs: refsInput(),
          diagramRefs: refsInput(),
          parts: vine
            .array(
              vine.object({
                diagramRef: refInput(),
                type: vine.enum(POINTED_TYPES),
                label: vine.string().trim().minLength(1).maxLength(POINTED_LABEL_MAX_LENGTH),
              }),
            )
            .maxLength(DECISION_LIMITS.parts),
          /** The elements of the project's `model` it names, by their `ref`; absent without one. */
          elementRefs: vine
            .array(refInput())
            .maxLength(DECISION_LIMITS.elements)
            .distinct()
            .optional(),
        }),
      )
      .maxLength(DECISION_LIMITS.perProject),
    /** Its architecture model, while `architecture-model` is on for the exporter; absent otherwise. */
    model: modelBundle().optional(),
  })

/**
 * An export file: projects whole, then the architectures that come by themselves and the agent
 * conventions, those the projects follow included, each once, and the account's workflow templates.
 * It holds no share link, access code, key or token, no tool, no code map and no generated file.
 */
export const bundleInput = vine.create(
  vine.object({
    format: vine.literal(TRANSFER_FORMAT),
    version: vine.literal(TRANSFER_VERSION),
    exportedAt: vine.string().maxLength(40),
    projects: vine.array(projectBundle()).maxLength(TRANSFER_LIMITS.items),
    architectures: vine.array(architectureBundle()).maxLength(TRANSFER_LIMITS.items),
    agentConfigs: vine.array(agentConfigBundle()).maxLength(TRANSFER_LIMITS.items),
    /** Absent from a file exported before they were. */
    workflowTemplates: vine
      .array(workflowTemplateBundle())
      .maxLength(WORKFLOW_TEMPLATES_MAX)
      .optional(),
  }),
)

export type Bundle = Infer<typeof bundleInput>
/** A file as this version writes it: every list is there. */
export type ExportedBundle = Bundle & Required<Pick<Bundle, 'workflowTemplates'>>
export type ProjectBundle = Bundle['projects'][number]
export type ArchitectureBundle = Bundle['architectures'][number]
export type AgentConfigBundle = Bundle['agentConfigs'][number]
export type WorkflowTemplateBundle = ExportedBundle['workflowTemplates'][number]
