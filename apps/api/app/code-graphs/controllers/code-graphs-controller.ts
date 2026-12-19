import type { HttpContext } from '@adonisjs/core/http'
import type { ArchitectureGraph } from '@coreloom-uml/codemap'
import { CODE_GRAPH_LIMITS } from '#app/code-graphs/constants/code-graph'
import { codeGraphOf } from '#app/code-graphs/services/code-graph'
import { graphNode, graphOverview } from '#app/code-graphs/services/code-graph-views'
import {
  CODE_MAP_NOT_READY,
  graphRefused,
  readyCodeMap,
} from '#app/code-graphs/services/ready-code-map'
import { codeGraphNodeInput } from '#app/code-graphs/validators/code-graphs-input'
import type {
  CodeGraphAnswerOutput,
  CodeGraphNodeAnswerOutput,
} from '#app/code-graphs/validators/code-graphs-output'
import { CODE_MAPS_NOT_FOUND } from '#app/code-maps/services/code-maps-flag'
import { CODE_MAP_NOT_FOUND } from '#app/code-maps/services/owned-code-map'
import { graphNodeElement } from '#app/model/services/element-code-links'

const NODE_NOT_FOUND = {
  error: { message: 'No node or process of the graph has this key' },
} as const

/**
 * The code graph of a map (`buildArchitectureGraph`), one level at a time: owner-scoped (a map
 * that isn't yours reads as 404), behind `code-maps` and `code-graph` (404 while either is off),
 * read with the session or an API token holding `read`. No model is called; the graph is computed
 * from the map when it is not stored yet, and a graph refused before it was stored answers 409
 * with its `reason` instead of being computed again.
 */
export default class CodeGraphsController {
  /** `GET /code-maps/:id/graph`: the system and application levels. */
  async show({ params, auth, response }: HttpContext) {
    const found = await readyCodeMap(params.id, auth.getUserOrFail())
    if (found === 'not_found') return response.notFound(CODE_MAP_NOT_FOUND)
    if (found === 'off') return response.notFound(CODE_MAPS_NOT_FOUND)
    if (found === 'not_ready') return response.conflict(CODE_MAP_NOT_READY)

    const result = await codeGraphOf(found)
    if ('failure' in result) return response.conflict(graphRefused(result.failure))
    const answer: CodeGraphAnswerOutput = { codeMapId: found.id, ...graphOverview(result.graph) }
    return response.ok(answer)
  }

  /** `GET /code-maps/:id/graph/nodes?key=&depth=`: one node opened, or one process. */
  async node({ params, request, auth, response }: HttpContext) {
    const found = await readyCodeMap(params.id, auth.getUserOrFail())
    if (found === 'not_found') return response.notFound(CODE_MAP_NOT_FOUND)
    if (found === 'off') return response.notFound(CODE_MAPS_NOT_FOUND)
    if (found === 'not_ready') return response.conflict(CODE_MAP_NOT_READY)
    const { key, depth } = await request.validateUsing(codeGraphNodeInput)

    const result = await codeGraphOf(found)
    if ('failure' in result) return response.conflict(graphRefused(result.failure))
    const graph: ArchitectureGraph = result.graph
    const view = graphNode(graph, key, depth ?? CODE_GRAPH_LIMITS.processDepth)
    if (!view) return response.notFound(NODE_NOT_FOUND)
    // The caller owns the map: the flag of the model is read for the map's owner.
    const element = await graphNodeElement(found, auth.getUserOrFail(), view.node)
    const answer: CodeGraphNodeAnswerOutput = { codeMapId: found.id, ...view, element }
    return response.ok(answer)
  }
}
