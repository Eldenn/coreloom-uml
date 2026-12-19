import { MODEL_LIMITS } from '@coreloom-uml/uml'
import vine from '@vinejs/vine'
import { DRAFT_LOCALES } from '#app/architecture-proposals/constants/code-drift'
import { PROPOSAL_ORIGINS, PROPOSAL_STATUSES } from '#app/architecture-proposals/constants/proposal'
import { llmCallFields } from '#app/llm/validators/llm-input'

const pageInput = () => vine.number().withoutDecimals().min(1)

/** `GET /projects/:id/proposals` query params: newest first, filtered by status and origin. */
export const listProposalsInput = vine.create(
  vine.object({
    status: vine.enum(PROPOSAL_STATUSES).optional(),
    origin: vine.enum(PROPOSAL_ORIGINS).optional(),
    page: pageInput().optional(),
    perPage: pageInput().optional(),
  }),
)

/**
 * `PATCH /proposal-items/:id`: the free texts of a pending operation, nothing else. An element's
 * label, description and technology; a relation's technology, never its label (its identity).
 * `null` (or `''`) clears a description or a technology.
 */
export const editProposalItemInput = vine.create(
  vine.object({
    label: vine.string().trim().minLength(1).maxLength(MODEL_LIMITS.labelLength).optional(),
    description: vine
      .string()
      .trim()
      .maxLength(MODEL_LIMITS.descriptionLength)
      .nullable()
      .optional(),
    technology: vine.string().trim().maxLength(MODEL_LIMITS.technologyLength).nullable().optional(),
  }),
)

/**
 * `POST /proposals/:id/drafts`: the provider the browser keeps (its key is the account's, read by
 * `resolveCredential`, never sent) and the language to write in (`en` when absent).
 */
export const draftProposalTextsInput = vine.create(
  vine.object({
    ...llmCallFields(),
    locale: vine.enum(DRAFT_LOCALES).optional(),
  }),
)
