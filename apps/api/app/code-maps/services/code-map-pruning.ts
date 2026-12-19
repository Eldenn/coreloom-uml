import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DRIFT_LIMITS } from '#app/architecture-proposals/constants/code-drift'
import { ProposalOrigin, ProposalStatus } from '#app/architecture-proposals/constants/proposal'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import { CODE_MAP_LIMITS } from '#app/code-maps/constants/code-map'
import CodeMap from '#app/code-maps/models/code-map'
import { deleteCodeMapRows } from '#app/code-maps/services/code-map-writes'

/**
 * Deletes the project's maps past its `CODE_MAP_LIMITS.perProject` newest, in the transaction
 * that adds one, but for the base maps the next drifts are computed from (O3): a pending code
 * proposal's, or one that left operations out (`truncated`), at most `DRIFT_LIMITS.keptBases` of
 * them, the newest proposals' first. One code proposal waits per lane, so each lane keeps its
 * base, and a project keeps at most that many maps past the limit; a lane whose base is deleted
 * anyway answers `base_gone` while its proposal waits. Returns the keys of their files (each
 * map's, and its graph's, as the deletion saw them): the caller deletes them once it commits.
 */
export async function pruneCodeMaps(
  projectId: number,
  trx: TransactionClientContract,
): Promise<(string | null)[]> {
  const older = await CodeMap.query({ client: trx })
    .where('projectId', projectId)
    .orderBy('createdAt', 'desc')
    .orderBy('id', 'desc')
    .offset(CODE_MAP_LIMITS.perProject)
    .select('id')
  if (older.length === 0) return []
  const olderIds = older.map((row) => row.id)
  const bases = await ArchitectureProposal.query({ client: trx })
    .where('projectId', projectId)
    .where('origin', ProposalOrigin.Code)
    .where((query) => query.where('status', ProposalStatus.Pending).orWhere('truncated', '>', 0))
    .whereIn('baseCodeMapId', olderIds)
    .orderBy('id', 'desc')
    .select('baseCodeMapId')
  const kept = new Set(
    [...new Set(bases.map((row) => row.baseCodeMapId))].slice(0, DRIFT_LIMITS.keptBases),
  )
  const doomed = olderIds.filter((id) => !kept.has(id))
  if (doomed.length === 0) return []
  return deleteCodeMapRows(trx, (query) => query.whereIn('id', doomed))
}
