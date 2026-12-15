// `?trail=` of the architecture page: the views a drill-down left, to climb back (`view-trail.tsx`).
// Dropped when it does not read, so a hand-edited address never breaks the page.
import { z } from 'zod'

import { TRAIL_LIMIT } from '@/model/generated-views'

export const viewTrailSearch = z
  .array(
    z.object({
      architectureId: z.number().int().positive(),
      diagramId: z.number().int().positive(),
      title: z.string().max(200),
    }),
  )
  .max(TRAIL_LIMIT)
  .optional()
  .catch(undefined)
