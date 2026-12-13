import { REQUIREMENT_EXTRACTION_LIMITS } from '@coreloom-uml/llm'
import vine from '@vinejs/vine'
import { llmCallFields } from '#app/llm/validators/llm-input'
import {
  REQUIREMENT_CATEGORIES,
  REQUIREMENT_LIMITS,
  REQUIREMENT_PRIORITIES,
} from '#app/requirements/constants/requirement'

export const statementInput = () =>
  vine.string().trim().minLength(1).maxLength(REQUIREMENT_LIMITS.statementLength)
export const measureInput = () =>
  vine.string().trim().maxLength(REQUIREMENT_LIMITS.measureLength).nullable()
export const categoryInput = () => vine.enum(REQUIREMENT_CATEGORIES)
export const priorityInput = () => vine.enum(REQUIREMENT_PRIORITIES)

/** `POST /projects/:id/requirements` */
export const createRequirementInput = vine.create(
  vine.object({
    category: categoryInput(),
    priority: priorityInput(),
    statement: statementInput(),
    measure: measureInput().optional(),
  }),
)

/** `PATCH /requirements/:id` — omitted fields are left as-is. */
export const updateRequirementInput = vine.create(
  vine.object({
    category: categoryInput().optional(),
    priority: priorityInput().optional(),
    statement: statementInput().optional(),
    measure: measureInput().optional(),
  }),
)

/** `GET /projects/:id/requirements` query params. */
export const listRequirementsInput = vine.create(
  vine.object({
    page: vine.number().withoutDecimals().min(1).optional(),
    perPage: vine.number().withoutDecimals().min(1).optional(),
  }),
)

/**
 * `POST /projects/:id/requirements/extractions`: one part of a document the browser read, cut
 * there so each request stays short, with the caller's provider.
 */
export const extractRequirementsInput = vine.create(
  vine.object({
    ...llmCallFields(),
    text: vine.string().minLength(1).maxLength(REQUIREMENT_EXTRACTION_LIMITS.partLength),
    /** Which part this is, from 0; below `parts`. */
    part: vine
      .number()
      .withoutDecimals()
      .min(0)
      .max(REQUIREMENT_EXTRACTION_LIMITS.parts - 1),
    parts: vine.number().withoutDecimals().min(1).max(REQUIREMENT_EXTRACTION_LIMITS.parts),
    documentName: vine
      .string()
      .trim()
      .maxLength(REQUIREMENT_EXTRACTION_LIMITS.documentNameLength)
      .nullable()
      .optional(),
  }),
)
