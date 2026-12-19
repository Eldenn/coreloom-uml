import logger from '@adonisjs/core/services/logger'
import {
  type ArchitectureGraph,
  buildArchitectureGraph,
  type CodeMap as CodeMapValue,
} from '@coreloom-uml/codemap'
import type CodeMap from '#app/code-maps/models/code-map'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { keyContentHashes } from '#app/code-maps/services/content-hash-key'
import { linkableNodes } from '#app/requirement-verdicts/services/linkable-nodes'
import { syncLinkOrphans } from '#app/requirement-verdicts/services/requirement-code-links'
import { markStaleVerdicts } from '#app/requirement-verdicts/services/requirement-verdicts'
import { requirementVerdictsEnabled } from '#app/requirement-verdicts/services/requirement-verdicts-flag'
import type User from '#app/users/models/user'

/**
 * What a new ready map changes in the project's requirement links and verdicts, while
 * `requirement-verdicts` (with `design-records` and `code-maps`) is on for its owner: a link whose
 * node the map does not hold is orphaned, one whose node came back is not any more; a verdict
 * whose read code may have changed (`markStaleVerdicts`, against the map's hashes keyed for the
 * project as they are stored) becomes stale. Only for the project's newest ready map (an older
 * one that becomes ready late says nothing of the code now). `graph` is the map's graph when it
 * was just computed; otherwise it is built here, in memory only. Never throws: a failure is
 * logged (its error name only) and changes nothing.
 */
export async function requirementLinksReady(
  codeMap: CodeMap,
  map: CodeMapValue,
  graph: ArchitectureGraph | null,
  owner: User,
): Promise<void> {
  try {
    if (!(await requirementVerdictsEnabled(owner))) return
    const latest = await latestReadyCodeMap(codeMap.projectId)
    if (latest?.id !== codeMap.id) return
    let read = graph
    if (!read) {
      try {
        read = buildArchitectureGraph(map)
      } catch {
        read = { version: 1, nodes: [], edges: [], processes: [] }
      }
    }
    const nodes = linkableNodes(map, read)
    const changed = await syncLinkOrphans(codeMap.projectId, (key) => nodes.has(key))
    const stale = await markStaleVerdicts(
      codeMap.projectId,
      keyContentHashes(codeMap.projectId, map),
    )
    if (changed.orphaned + changed.back + stale > 0) {
      logger.info({ codeMapId: codeMap.id, ...changed, stale }, 'requirement links checked')
    }
  } catch (error) {
    logger.warn(
      { codeMapId: codeMap.id, reason: error instanceof Error ? error.name : 'unknown' },
      'requirement links not checked against the new map',
    )
  }
}
