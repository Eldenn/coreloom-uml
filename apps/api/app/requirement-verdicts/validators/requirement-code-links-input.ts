import vine from '@vinejs/vine'
import { CODE_MAP_LIMITS } from '#app/code-maps/constants/code-map'
import { llmCallFields } from '#app/llm/validators/llm-input'
import { REQUIREMENT_LINK_DECISIONS } from '#app/requirement-verdicts/constants/requirement-code-links'

/**
 * `POST /requirements/:id/code-links/proposals`: the provider the browser keeps (its key is the
 * account's, never sent). The answer is code keys only: no text is written, so no locale.
 */
export const proposeRequirementLinksInput = vine.create(vine.object(llmCallFields()))

/** `POST /requirements/:id/code-links`: a node of the newest ready map, linked by the owner. */
export const createRequirementLinkInput = vine.create(
  vine.object({
    codeKey: vine.string().minLength(1).maxLength(CODE_MAP_LIMITS.codeKey),
  }),
)

/** `PATCH /requirement-code-links/:id`: the owner confirms or dismisses a link. */
export const updateRequirementLinkInput = vine.create(
  vine.object({
    state: vine.enum(REQUIREMENT_LINK_DECISIONS),
  }),
)
