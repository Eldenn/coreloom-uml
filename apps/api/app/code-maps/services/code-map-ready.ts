import logger from '@adonisjs/core/services/logger'
import type { CodeMap as CodeMapValue } from '@coreloom-uml/codemap'
import { computeCodeGraph } from '#app/code-graphs/services/code-graph'
import { codeGraphEnabled } from '#app/code-graphs/services/code-graph-flag'
import type CodeMap from '#app/code-maps/models/code-map'
import User from '#app/users/models/user'

/**
 * The one moment a map becomes ready, whichever way it came (an upload or `map push`, a GitHub
 * import): called once its row is committed as ready, with the map just stored. What derives from
 * a ready map hangs here, so that both ways stay alike: today its code graph, while `code-graph`
 * is on for the map's owner. Nothing here fails the map: a graph that cannot be computed is logged
 * (the reason only, no content) and computed again by the graph route on its first read; a graph
 * refused before it is stored (`graph_failure`) is logged by `computeCodeGraph`.
 */
export async function codeMapReady(codeMap: CodeMap, map: CodeMapValue): Promise<void> {
  try {
    const owner = await User.find(codeMap.userId)
    if (!owner || !(await codeGraphEnabled(owner))) return
    await computeCodeGraph(codeMap, map)
  } catch (error) {
    logger.warn(
      { codeMapId: codeMap.id, reason: error instanceof Error ? error.name : 'unknown' },
      'code graph not computed; the graph route computes it on its first read',
    )
  }
}
