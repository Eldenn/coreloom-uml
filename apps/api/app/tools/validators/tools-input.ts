import vine from '@vinejs/vine'
import {
  TOOL_REASON_MAX_LENGTH,
  TOOL_REVIEW_STATUSES,
  TOOL_STATES,
} from '#app/tools/constants/tool'

const TOOLS_SEARCH_MAX_LENGTH = 100

const listFields = () => ({
  page: vine.number().withoutDecimals().min(1).optional(),
  perPage: vine.number().withoutDecimals().min(1).optional(),
  search: vine.string().trim().maxLength(TOOLS_SEARCH_MAX_LENGTH).optional(),
})

/** `GET /tools`: the tools an agent convention can attach, found by name or description. */
export const listToolsInput = vine.create(vine.object(listFields()))

/** `GET /admin/tools`: every catalog tool, `state` narrowing to where it stands. */
export const listAdminToolsInput = vine.create(
  vine.object({ ...listFields(), state: vine.enum(TOOL_STATES).optional() }),
)

const reason = () =>
  vine.string().trim().minLength(1).maxLength(TOOL_REASON_MAX_LENGTH).nullable().optional()

/** `PATCH /admin/tools/:id`: keep this tool from being attached (with why), or allow it again. */
export const blockToolInput = vine.create(
  vine.object({ blocked: vine.boolean(), reason: reason() }),
)

/** `PATCH /admin/tool-versions/:id`: approve or reject one version. */
export const reviewToolVersionInput = vine.create(
  vine.object({ status: vine.enum(TOOL_REVIEW_STATUSES), reason: reason() }),
)
