import vine from '@vinejs/vine'
import { LLM_MODEL_MAX_LENGTH, PROVIDER_KINDS } from '#app/llm/constants/llm'
import { llmCallFields } from '#app/llm/validators/llm-input'
import {
  REQUIREMENT_REVIEW_CAP,
  REQUIREMENT_VERDICT_RESOLUTIONS,
} from '#app/requirement-verdicts/constants/requirement-reviews'

const LOCALES = ['en', 'fr'] as const

/** `GET /projects/:id/requirement-reviews/estimate?kind=&model=&capUsd=` */
export const reviewEstimateInput = vine.create(
  vine.object({
    kind: vine.enum(PROVIDER_KINDS),
    model: vine.string().trim().minLength(1).maxLength(LLM_MODEL_MAX_LENGTH),
    capUsd: vine
      .number()
      .min(REQUIREMENT_REVIEW_CAP.minUsd)
      .max(REQUIREMENT_REVIEW_CAP.maxUsd)
      .optional(),
  }),
)

/**
 * `POST /projects/:id/requirement-reviews`: the provider the browser keeps (its key is the
 * account's, never sent) and the cap in US dollars (`REQUIREMENT_REVIEW_CAP`; below one call's
 * bound, 422), ignored for a provider with no price table, which is capped in tokens.
 */
export const createReviewInput = vine.create(
  vine.object({
    ...llmCallFields(),
    capUsd: vine
      .number()
      .min(REQUIREMENT_REVIEW_CAP.minUsd)
      .max(REQUIREMENT_REVIEW_CAP.maxUsd)
      .optional(),
  }),
)

/**
 * `POST /requirement-reviews/:id/verdicts`: one requirement, the comment in `locale`, and the
 * provider the browser keeps, which must be the session's (409 `provider_changed` otherwise).
 */
export const judgeRequirementInput = vine.create(
  vine.object({
    ...llmCallFields(),
    requirementId: vine.number().withoutDecimals().min(1),
    locale: vine.enum(LOCALES).optional(),
  }),
)

/** `PATCH /requirement-verdicts/:id` */
export const updateVerdictInput = vine.create(
  vine.object({
    resolution: vine.enum(REQUIREMENT_VERDICT_RESOLUTIONS),
  }),
)
