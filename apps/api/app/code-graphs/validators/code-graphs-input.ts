import vine from '@vinejs/vine'
import { CODE_GRAPH_LIMITS } from '#app/code-graphs/constants/code-graph'
import { CODE_MAP_LIMITS } from '#app/code-maps/constants/code-map'

/**
 * `GET /code-maps/:id/graph/nodes?key=&depth=`: the node's key travels as a query parameter, since
 * a key holds `/` and spaces (`route:apps/api POST /projects/:id`), which a path parameter cannot.
 * `depth` cuts the processes' calls (default and maximum `CODE_GRAPH_LIMITS.processDepth`).
 */
export const codeGraphNodeInput = vine.create(
  vine.object({
    key: vine.string().minLength(1).maxLength(CODE_MAP_LIMITS.codeKey),
    depth: vine.number().withoutDecimals().min(0).max(CODE_GRAPH_LIMITS.processDepth).optional(),
  }),
)
