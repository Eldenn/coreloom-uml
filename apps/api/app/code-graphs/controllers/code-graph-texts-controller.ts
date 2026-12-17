import type { HttpContext } from '@adonisjs/core/http'
import { textSubjects } from '@coreloom-uml/codemap'
import { codeGraphOf } from '#app/code-graphs/services/code-graph'
import { graphTexts } from '#app/code-graphs/services/code-graph-texts'
import {
  CODE_MAP_NOT_READY,
  graphRefused,
  readyCodeMap,
} from '#app/code-graphs/services/ready-code-map'
import { CODE_MAPS_NOT_FOUND } from '#app/code-maps/services/code-maps-flag'
import { CODE_MAP_NOT_FOUND } from '#app/code-maps/services/owned-code-map'

/**
 * The texts of a code graph: a name and a sentence per business module and per process, kept by
 * code key in the map's project. Behind `code-maps` and `code-graph` (404 while either is off),
 * owner-scoped (404).
 */
export default class CodeGraphTextsController {
  /**
   * `GET /code-maps/:id/graph/texts`: the texts of this map's modules and processes, each saying
   * whether the structure it was written from changed, and the keys without one. Session or API
   * token with `read`. No model is called.
   */
  async index({ params, auth, response }: HttpContext) {
    const found = await readyCodeMap(params.id, auth.getUserOrFail())
    if (found === 'not_found') return response.notFound(CODE_MAP_NOT_FOUND)
    if (found === 'off') return response.notFound(CODE_MAPS_NOT_FOUND)
    if (found === 'not_ready') return response.conflict(CODE_MAP_NOT_READY)

    const result = await codeGraphOf(found)
    if ('failure' in result) return response.conflict(graphRefused(result.failure))
    return response.ok(await graphTexts(found.id, found.projectId, textSubjects(result.graph)))
  }
}
