import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DRIFT_LIMITS } from '#app/architecture-proposals/constants/code-drift'
import { ProposalOrigin, ProposalStatus } from '#app/architecture-proposals/constants/proposal'
import { CODE_MAP_LIMITS } from '#app/code-maps/constants/code-map'
import CodeMap from '#app/code-maps/models/code-map'
import { deleteCodeMapRows } from '#app/code-maps/services/code-map-writes'

/**
 * Deletes the project's maps past its `CODE_MAP_LIMITS.perProject` newest, in the transaction
 * that adds one, but for the base maps the next drifts are computed from (O3): the latest code
 * proposal of each lane's, while it waits or left operations out (`truncated > 0`), at most
 * `DRIFT_LIMITS.keptBases` of them, the newest proposals' first. One code proposal waits per lane,
 * so each lane keeps its base, and a project keeps at most that many maps past the limit; a lane
 * whose base is deleted anyway answers `base_gone` while its proposal waits. Returns the keys of
 * their files (each map's, and its graph's, as the deletion saw them): the caller deletes them
 * once it commits.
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
  const olderIds = new Set(older.map((row) => row.id))
  // The latest code proposal of each lane (repository and branch, nulls one value each), the one
  // the next drift of that lane reads (`baseMap`): its base is kept while it waits, or while it
  // left operations out. An older proposal of a lane keeps nothing.
  const latest: {
    id: number
    base_code_map_id: number | null
    status: string
    truncated: number
  }[] = (
    await trx.rawQuery(
      `select distinct on (repository_url, branch) id, base_code_map_id, status, truncated
           from architecture_proposals
          where project_id = ? and origin = ?
          order by repository_url, branch, id desc`,
      [projectId, ProposalOrigin.Code],
    )
  ).rows
  const kept = new Set(
    latest
      .filter((row) => row.status === ProposalStatus.Pending || row.truncated > 0)
      .filter((row) => row.base_code_map_id !== null && olderIds.has(row.base_code_map_id))
      .sort((a, b) => b.id - a.id)
      .slice(0, DRIFT_LIMITS.keptBases)
      .map((row) => row.base_code_map_id),
  )
  const doomed = [...olderIds].filter((id) => !kept.has(id))
  if (doomed.length === 0) return []
  return deleteCodeMapRows(trx, (query) => query.whereIn('id', doomed))
}
