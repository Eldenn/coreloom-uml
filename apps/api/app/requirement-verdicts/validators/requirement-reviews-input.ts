import { CODE_MAP_LIMITS } from '@coreloom-uml/codemap'
import vine from '@vinejs/vine'
import { LLM_MODEL_MAX_LENGTH, PROVIDER_KINDS } from '#app/llm/constants/llm'
import { llmCallFields } from '#app/llm/validators/llm-input'
import {
  REQUIREMENT_REVIEW_CAP,
  REQUIREMENT_REVIEW_LIMITS,
  REQUIREMENT_VERDICT_RESOLUTIONS,
  RULE_PASS_LIMITS,
  VERDICT_RUN_SCOPES,
} from '#app/requirement-verdicts/constants/requirement-reviews'

const LOCALES = ['en', 'fr'] as const

/** `GET /projects/:id/requirement-reviews/estimate?kind=&model=&capUsd=&scope=` */
export const reviewEstimateInput = vine.create(
  vine.object({
    kind: vine.enum(PROVIDER_KINDS),
    model: vine.string().trim().minLength(1).maxLength(LLM_MODEL_MAX_LENGTH),
    capUsd: vine
      .number()
      .min(REQUIREMENT_REVIEW_CAP.minUsd)
      .max(REQUIREMENT_REVIEW_CAP.maxUsd)
      .optional(),
    scope: vine.enum(VERDICT_RUN_SCOPES).optional(),
  }),
)

/**
 * `POST /projects/:id/verdict-runs`: the requirements to judge, by id (left out: those the
 * estimate counts for the same `scope`, `pending` by default; ignored when ids are given), the
 * comments in `locale`, the provider the browser keeps (its key is the account's, never sent) and
 * the run's cap in US dollars (`REQUIREMENT_REVIEW_CAP`; below one call's bound, 422), ignored for a provider with no price table, which is capped in tokens.
 */
export const startVerdictsInput = vine.create(
  vine.object({
    ...llmCallFields(),
    requirementIds: vine
      .array(vine.number().withoutDecimals().min(1))
      .maxLength(REQUIREMENT_REVIEW_LIMITS.requirementsPerReview)
      .distinct()
      .optional(),
    scope: vine.enum(VERDICT_RUN_SCOPES).optional(),
    capUsd: vine
      .number()
      .min(REQUIREMENT_REVIEW_CAP.minUsd)
      .max(REQUIREMENT_REVIEW_CAP.maxUsd)
      .optional(),
    locale: vine.enum(LOCALES).optional(),
  }),
)

/** `PATCH /requirement-verdicts/:id` */
export const updateVerdictInput = vine.create(
  vine.object({
    resolution: vine.enum(REQUIREMENT_VERDICT_RESOLUTIONS),
  }),
)

/**
 * `POST /projects/:id/code-rule-runs`: the business modules to read, by their keys in the code
 * graph of the newest ready map (a `domain`, or a folder `module` where the application declares
 * none), the rules in `locale`, the provider the browser keeps and the run's cap in US dollars
 * (ignored for a provider with no price table, which is capped in tokens).
 */
export const startCodeRulesInput = vine.create(
  vine.object({
    ...llmCallFields(),
    moduleKeys: vine
      .array(vine.string().minLength(1).maxLength(CODE_MAP_LIMITS.key))
      .minLength(1)
      .maxLength(RULE_PASS_LIMITS.modulesPerReview)
      .distinct(),
    capUsd: vine
      .number()
      .min(REQUIREMENT_REVIEW_CAP.minUsd)
      .max(REQUIREMENT_REVIEW_CAP.maxUsd)
      .optional(),
    locale: vine.enum(LOCALES).optional(),
  }),
)
