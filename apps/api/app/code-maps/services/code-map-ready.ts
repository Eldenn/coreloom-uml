import logger from '@adonisjs/core/services/logger'
import type { CodeMap as CodeMapValue } from '@coreloom-uml/codemap'
import { syncCodeArchitecture } from '#app/code-graphs/services/code-architecture'
import { computeCodeGraph } from '#app/code-graphs/services/code-graph'
import { codeGraphEnabled } from '#app/code-graphs/services/code-graph-flag'
import type CodeMap from '#app/code-maps/models/code-map'
import User from '#app/users/models/user'

/**
 * The one moment a map becomes ready, whichever way it came (an upload or `map push`, a GitHub
 * import): called once its row is committed as ready, with the map just stored. What derives from
 * a ready map hangs here, so that both ways stay alike: today its code graph and the project's
 * generated "Code" architecture, while `code-graph` is on for the map's owner. Nothing here fails
 * the map: what cannot be done is logged (the reason only, no content); the graph route computes
 * a missing graph on its first read, and the next map updates the architecture.
 */
export async function codeMapReady(codeMap: CodeMap, map: CodeMapValue): Promise<void> {
  let result: Awaited<ReturnType<typeof computeCodeGraph>>
  try {
    const owner = await User.find(codeMap.userId)
    if (!owner || !(await codeGraphEnabled(owner))) return
    result = await computeCodeGraph(codeMap, map)
  } catch (error) {
    logger.warn(
      { codeMapId: codeMap.id, reason: error instanceof Error ? error.name : 'unknown' },
      'code graph not computed; the graph route computes it on its first read',
    )
    return
  }
  // A graph refused (`graph_failure`) is logged by `computeCodeGraph`; nothing derives from it.
  if (!('graph' in result)) return
  const { graph } = result
  try {
    await syncCodeArchitecture(codeMap, graph)
  } catch (error) {
    logger.warn(
      { codeMapId: codeMap.id, reason: error instanceof Error ? error.name : 'unknown' },
      'generated architecture not updated; the next map updates it',
    )
  }
}
