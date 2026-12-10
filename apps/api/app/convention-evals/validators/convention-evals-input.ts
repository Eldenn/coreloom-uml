import vine from '@vinejs/vine'
import { CONVENTION_EVAL_CAP_USD } from '#app/convention-evals/constants/convention-evals'
import {
  RULE_FOLLOWED_ANSWERS,
  TASK_DONE_ANSWERS,
} from '#app/convention-evals/services/trial-verdict'

/** `PUT /admin/convention-evals`: the cap of a run for the whole instance, in US dollars. */
export const saveConventionEvalSettingsInput = vine.create(
  vine.object({
    capUsd: vine
      .number()
      .decimal([0, 2])
      .min(CONVENTION_EVAL_CAP_USD.min)
      .max(CONVENTION_EVAL_CAP_USD.max),
  }),
)

/**
 * `PATCH /agent-configs/:id/evals/:runId/trials/:trialId`: the owner's verdict on a trial, either
 * `unusable` or its two answers; null removes it.
 */
export const judgeTrialInput = vine.create(
  vine.object({
    verdict: vine
      .union([
        vine.union.if(
          (value) => vine.helpers.isObject(value) && 'unusable' in value,
          vine.object({ unusable: vine.literal(true) }),
        ),
        vine.union.else(
          vine.object({
            taskDone: vine.enum(TASK_DONE_ANSWERS),
            ruleFollowed: vine.enum(RULE_FOLLOWED_ANSWERS),
          }),
        ),
      ])
      .nullable(),
  }),
)

/** `GET /agent-configs/:id/evals` query params. */
export const listConventionEvalsInput = vine.create(
  vine.object({
    page: vine.number().withoutDecimals().min(1).optional(),
    perPage: vine.number().withoutDecimals().min(1).optional(),
  }),
)
