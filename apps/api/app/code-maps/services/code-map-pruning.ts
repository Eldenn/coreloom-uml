import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { ProposalOrigin, ProposalStatus } from '#app/architecture-proposals/constants/proposal'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import { CODE_MAP_LIMITS } from '#app/code-maps/constants/code-map'
import CodeMap from '#app/code-maps/models/code-map'
import { deleteCodeMapRows } from '#app/code-maps/services/code-map-writes'

/**
 * Deletes the project's maps past its `CODE_MAP_LIMITS.perProject` newest, in the transaction
 * that adds one, but for one: the base map of the newest pending code proposal (O3: the next
 * drift of its branch is computed from it), so a project keeps at most one map past the limit.
 * Returns the keys of their files (each map's, and its graph's, as the deletion saw them): the
 * caller deletes them once it commits.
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
  const kept = await ArchitectureProposal.query({ client: trx })
    .where('projectId', projectId)
    .where('origin', ProposalOrigin.Code)
    .where('status', ProposalStatus.Pending)
    .whereIn('baseCodeMapId', olderIds)
    .orderBy('id', 'desc')
    .select('baseCodeMapId')
    .first()
  const doomed = olderIds.filter((id) => id !== kept?.baseCodeMapId)
  if (doomed.length === 0) return []
  return deleteCodeMapRows(trx, (query) => query.whereIn('id', doomed))
}
