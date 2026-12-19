import vine from '@vinejs/vine'
import type { FieldContext } from '@vinejs/vine/types'
import { CODE_SOURCE_VIEW_LIMITS } from '#app/code-maps/constants/code-map'
import { GITHUB_SOURCE_LIMITS } from '#app/github/constants/github'

const line = () => vine.number().withoutDecimals().min(1)

/**
 * `to` ends a range of at most `CODE_SOURCE_VIEW_LIMITS.lines` lines starting at `from`. The
 * parent holds `from` as it came, a string of the query: read as a number here; a `from` that is
 * not one is refused by its own rules.
 */
const lineRange = vine.createRule((value: unknown, _options: undefined, field: FieldContext) => {
  const from = Number((field.parent as { from?: unknown } | undefined)?.from)
  if (typeof value !== 'number' || !Number.isFinite(from)) return
  if (value < from || value - from + 1 > CODE_SOURCE_VIEW_LIMITS.lines) {
    field.report(
      `The {{ field }} field must be at least from, and at most ${String(CODE_SOURCE_VIEW_LIMITS.lines)} lines after it`,
      'lineRange',
      field,
    )
  }
})

/**
 * `GET /code-maps/:id/source?path=&from=&to=`: a file of the map (`path`, its key, checked
 * against the map by the controller), whole, or lines `from` to `to` (1-based, inclusive, both
 * or neither, at most `CODE_SOURCE_VIEW_LIMITS.lines` lines). The path travels as a query
 * parameter since it holds `/`; the route makes no trace span (`instrumentation.ts`).
 */
export const codeSourceViewInput = vine.create(
  vine.object({
    path: vine.string().minLength(1).maxLength(GITHUB_SOURCE_LIMITS.pathLength),
    from: line().optional().requiredIfExists('to'),
    to: line().use(lineRange()).optional().requiredIfExists('from'),
  }),
)
