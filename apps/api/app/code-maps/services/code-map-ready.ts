import logger from '@adonisjs/core/services/logger'
import type { ArchitectureGraph, CodeMap as CodeMapValue } from '@coreloom-uml/codemap'
import { DRIFT_LIMITS, driftJobId } from '#app/architecture-proposals/constants/code-drift'
import { computeCodeGraph } from '#app/code-graphs/services/code-graph'
import { codeGraphEnabled } from '#app/code-graphs/services/code-graph-flag'
import type CodeMap from '#app/code-maps/models/code-map'
import ComputeArchitectureDriftJob from '#app/jobs/compute-architecture-drift_job'
import { codeLinksEnabled } from '#app/model/services/element-code-links'
import { requirementLinksReady } from '#app/requirement-verdicts/services/requirement-links-ready'
import { TIMED_OUT, within } from '#app/shared/timing/within'
import User from '#app/users/models/user'

/**
 * The one moment a map becomes ready, whichever way it came (an upload or `map push`, a GitHub
 * import): called once its row is committed as ready, with the map as received (its content
 * hashes not keyed yet: a reader that compares them with stored maps keys them first,
 * `keyContentHashes`). What derives from
 * a ready map hangs here, so that both ways stay alike: its code graph, while `code-graph` is on
 * for the map's owner, then its architecture drift (`ComputeArchitectureDriftJob`), while
 * `architecture-model`, `architecture-agents` and `code-maps` are, then the project's requirement
 * links (orphaned or back), while `requirement-verdicts` is. Nothing here fails the map: a graph
 * that cannot be computed is logged (the reason only, no content) and computed again by the graph
 * route on its first read; a graph refused before it is stored (`graph_failure`) is logged by
 * `computeCodeGraph`; a drift that cannot be queued is logged by ids and error name.
 */
export async function codeMapReady(codeMap: CodeMap, map: CodeMapValue): Promise<void> {
  let owner: User | null
  try {
    owner = await User.find(codeMap.userId)
  } catch (error) {
    logger.warn(
      { codeMapId: codeMap.id, reason: error instanceof Error ? error.name : 'unknown' },
      'code map owner not read; nothing derived from the map',
    )
    return
  }
  if (!owner) return
  const graph = await readyGraph(codeMap, map, owner)
  await queueArchitectureDrift(codeMap, owner)
  await requirementLinksReady(codeMap, map, graph, owner)
}

/** The map's code graph, computed and stored while `code-graph` is on; null otherwise. */
async function readyGraph(
  codeMap: CodeMap,
  map: CodeMapValue,
  owner: User,
): Promise<ArchitectureGraph | null> {
  try {
    if (!(await codeGraphEnabled(owner))) return null
    const result = await computeCodeGraph(codeMap, map)
    return 'graph' in result ? result.graph : null
  } catch (error) {
    logger.warn(
      { codeMapId: codeMap.id, reason: error instanceof Error ? error.name : 'unknown' },
      'code graph not computed; the graph route computes it on its first read',
    )
    return null
  }
}

/**
 * Queues the drift of a map that just became ready, while the three flags are on for its owner
 * (the job checks them again, with the project's links). Bounded by `DRIFT_LIMITS.queueTimeoutMs`
 * (the shared Redis connection holds commands while it reconnects, like webhooks' `within`) and
 * never throws: the map is ready whether its drift is queued or not.
 */
export async function queueArchitectureDrift(
  codeMap: Pick<CodeMap, 'id'>,
  owner: User,
): Promise<boolean> {
  try {
    if (!(await codeLinksEnabled(owner))) return false
    const queued = await within(
      Promise.resolve(
        ComputeArchitectureDriftJob.dispatch({ codeMapId: codeMap.id }).with(
          'jobId',
          driftJobId(codeMap.id),
        ),
      ),
      DRIFT_LIMITS.queueTimeoutMs,
    )
    if (queued !== TIMED_OUT) return true
    logger.warn({ codeMapId: codeMap.id, timedOut: true }, 'architecture drift not queued')
  } catch (error) {
    logger.warn(
      { codeMapId: codeMap.id, reason: error instanceof Error ? error.name : 'unknown' },
      'architecture drift not queued',
    )
  }
  return false
}
