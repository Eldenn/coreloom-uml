import vine from '@vinejs/vine'
import { AI_RUN_KINDS } from '#app/ai-runs/constants/ai-runs'

/** `GET /projects/:id/ai-runs?kind=` */
export const listAiRunsInput = vine.create(
  vine.object({
    kind: vine.enum(AI_RUN_KINDS),
  }),
)
