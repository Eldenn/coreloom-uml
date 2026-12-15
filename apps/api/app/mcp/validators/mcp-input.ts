import { agentModelChangeSchema, MODEL_CHANGE_LIMITS, MODEL_LIMITS } from '@coreloom-uml/uml'
import { z } from 'zod'
import { PROPOSAL_LIMITS } from '#app/architecture-proposals/constants/proposal'
import { DECISION_LIMITS } from '#app/decisions/constants/decision'
import { DIAGRAM_FORMATS } from '#app/diagrams/constants/diagram'

// Tool arguments are zod shapes, not VineJS: the MCP SDK validates them and publishes them to
// the client as JSON Schema.
const id = () => z.number().int().positive()

export const listDiagramsInput = {
  projectId: id()
    .optional()
    .describe('A project id from list_projects. Leave out for diagrams outside any project.'),
}

export const getDiagramInput = {
  diagramId: id().describe('A diagram id from list_diagrams.'),
  format: z
    .enum(DIAGRAM_FORMATS)
    .optional()
    .describe('The text format to return. Defaults to the format the diagram was last edited in.'),
}

export const getAgentConventionsInput = {
  configId: id()
    .optional()
    .describe('An agent conventions id from list_agent_conventions. Pass this or projectId.'),
  projectId: id()
    .optional()
    .describe('A project id from list_projects, for the conventions of that project.'),
}

export const getCodeConformanceInput = {
  projectId: id().describe('A project id from list_projects.'),
  diagramId: id()
    .optional()
    .describe('A diagram id from list_diagrams, to read that diagram only. Leave out for all.'),
}

export const listRequirementsInput = {
  projectId: id().describe('A project id from list_projects.'),
}

export const listDecisionsInput = {
  projectId: id().describe('A project id from list_projects.'),
  includeSuperseded: z
    .boolean()
    .optional()
    .describe('Also list the decisions another one replaced. Left out, only those still standing.'),
}

export const listUndocumentedProcessesInput = {
  projectId: id().describe('A project id from list_projects.'),
}

const text = (max: number) => z.string().trim().max(max)
const ids = () => z.array(id()).max(DECISION_LIMITS.links)

/** The bounds of `createDecisionInput`. No status: a proposal is always `proposed`. */
export const proposeDecisionInput = {
  projectId: id().describe('A project id from list_projects.'),
  title: text(DECISION_LIMITS.titleLength).min(1).describe('The question decided.'),
  context: text(DECISION_LIMITS.textLength)
    .optional()
    .describe('Why the question came up: what in the code or the task made the design not hold.'),
  options: z
    .array(
      z.object({
        name: text(DECISION_LIMITS.optionNameLength).min(1),
        pros: text(DECISION_LIMITS.optionTextLength).optional().describe('What speaks for it.'),
        cons: text(DECISION_LIMITS.optionTextLength).optional().describe('What speaks against it.'),
      }),
    )
    .min(1)
    .max(DECISION_LIMITS.options)
    .describe('The options weighed, each named once.'),
  chosen: text(DECISION_LIMITS.optionNameLength)
    .min(1)
    .optional()
    .describe('The name of the option you went with, one of options.'),
  consequences: text(DECISION_LIMITS.textLength)
    .optional()
    .describe('What the choice costs or makes necessary.'),
  requirementIds: ids().optional().describe('Requirements of the project (list_requirements).'),
  diagramIds: ids().optional().describe('Diagrams of the project it shapes (list_diagrams).'),
  supersedesId: id()
    .optional()
    .describe(
      'A decision of the project (list_decisions) this one says no longer holds. Only named for the owner: it stays as it is.',
    ),
  elementKeys: z
    .array(z.string().min(1).max(MODEL_LIMITS.keyLength))
    .max(DECISION_LIMITS.elements)
    .optional()
    .describe(
      "Keys of elements of the project's architecture model (get_model) the decision is about. A key that is not one is refused.",
    ),
}

/**
 * The JSON Schema of one operation an agent can send, published as the items of `changes`. The
 * SDK does not check them against it: `createProposal` reads the batch as sent (secrets first,
 * then the schema), so that no message of a check before it repeats a value.
 */
const changeJsonSchema = (() => {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(agentModelChangeSchema, {
    io: 'input',
    target: 'draft-7',
    unrepresentable: 'any',
  })
  return schema
})()

/** No space and no control or format character (a bidi mark): a Git branch name. */
const BRANCH_PATTERN = /^[^\s\p{Cc}\p{Cf}]+$/u
/** A commit id, short or whole, SHA-1 or SHA-256, in lowercase as Git writes it. */
const COMMIT_PATTERN = new RegExp(`^[0-9a-f]{7,${PROPOSAL_LIMITS.commitSha}}$`)

/**
 * `propose_architecture_change`'s arguments. `summary` and `changes` are only checked for their
 * type here: the batch is `createProposal`'s to read, as the agent sent it.
 */
export const proposeArchitectureChangeInput = {
  projectId: id().describe('A project id from list_projects.'),
  summary: z
    .string()
    .describe(
      `What the batch does and why, in one line of at most ${String(MODEL_CHANGE_LIMITS.summary)} characters: the owner reads it first.`,
    ),
  changes: z.array(z.unknown()).meta({
    description:
      `The operations, at most ${String(MODEL_CHANGE_LIMITS.changesPerBatch)}, in the order they apply. ` +
      'Name elements by their key (get_model); a new element gets a new key, which the next ' +
      'operations of the batch may name. An element is never deleted: deprecate it.',
    items: changeJsonSchema,
  }),
  branch: z
    .string()
    .min(1)
    .max(PROPOSAL_LIMITS.branch)
    .regex(BRANCH_PATTERN)
    .optional()
    .describe('The Git branch the change was made on, if any.'),
  commit: z
    .string()
    .regex(COMMIT_PATTERN)
    .optional()
    .describe('The commit id the change was made in, if any: 7 to 64 lowercase hex characters.'),
}

export const listArchitectureProposalsInput = {
  projectId: id().describe('A project id from list_projects.'),
}
