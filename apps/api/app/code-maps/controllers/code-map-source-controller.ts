import type { HttpContext } from '@adonisjs/core/http'
import { CODE_MAP_NOT_READY, readyCodeMap } from '#app/code-graphs/services/ready-code-map'
import { readCodeMapFile } from '#app/code-maps/services/code-map-storage'
import { CODE_MAPS_NOT_FOUND } from '#app/code-maps/services/code-maps-flag'
import { isFileOfMap, viewSource } from '#app/code-maps/services/code-source-view'
import { CODE_MAP_NOT_FOUND } from '#app/code-maps/services/owned-code-map'
import { codeSourceViewInput } from '#app/code-maps/validators/code-map-source-input'
import type { CodeSourceViewOutput } from '#app/code-maps/validators/code-map-source-output'

const FILE_NOT_FOUND = { error: { message: 'No file of this map has this path' } } as const

/**
 * The code panel (`GET /code-maps/:id/source`): one text file of the map's repository at the
 * map's commit, whole or a range of its lines, read on demand in a sandbox of its own
 * (`viewSource`). The one answer of the API that holds source code, so it is the narrowest:
 * the owner's session only (an API token, whatever its abilities, reads 404 like a map that is
 * not yours), behind `code-maps` and `code-graph` (404 while either is off), a path that is a
 * file of that map (404 otherwise), at most `CODE_SOURCE_VIEW_LIMITS.perMinute` reads a minute
 * (`codeSourceViewThrottle`). Answered with `Cache-Control: no-store` and no `ETag`; nothing of
 * it is stored, cached, logged or sent to a model.
 */
export default class CodeMapSourceController {
  async show({ params, request, auth, response }: HttpContext) {
    // The route takes both guards so that a token reads the same 404 as everything else here.
    if (auth.authenticatedViaGuard !== 'web') return response.notFound(CODE_MAPS_NOT_FOUND)
    const user = auth.getUserOrFail()
    const found = await readyCodeMap(params.id, user)
    if (found === 'not_found') return response.notFound(CODE_MAP_NOT_FOUND)
    if (found === 'off') return response.notFound(CODE_MAPS_NOT_FOUND)
    if (found === 'not_ready') return response.conflict(CODE_MAP_NOT_READY)
    const { path, from, to } = await request.validateUsing(codeSourceViewInput)

    if (!isFileOfMap(await readCodeMapFile(found.storageKey), path)) {
      return response.notFound(FILE_NOT_FOUND)
    }
    const range = from !== undefined && to !== undefined ? { from, to } : null
    const view = await viewSource(found, user, path, range)
    const answer: CodeSourceViewOutput = {
      codeMapId: found.id,
      path,
      commitSha: found.commitSha,
      ...view,
    }
    response.header('Cache-Control', 'no-store')
    return response.ok(answer)
  }
}
