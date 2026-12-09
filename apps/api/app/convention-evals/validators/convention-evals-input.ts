import vine from '@vinejs/vine'
import { CONVENTION_EVAL_CAP_USD } from '#app/convention-evals/constants/convention-evals'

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

/** `GET /agent-configs/:id/evals` query params. */
export const listConventionEvalsInput = vine.create(
  vine.object({
    page: vine.number().withoutDecimals().min(1).optional(),
    perPage: vine.number().withoutDecimals().min(1).optional(),
  }),
)
