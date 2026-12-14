import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { CODE_MAP_LIMITS } from '#app/code-maps/constants/code-map'
import CodeMap from '#app/code-maps/models/code-map'
import { deleteCodeMapRows } from '#app/code-maps/services/code-map-writes'

/**
 * Deletes the project's maps past its `CODE_MAP_LIMITS.perProject` newest, in the transaction
 * that adds one. Returns the keys of their files (each map's, and its graph's, as the deletion saw
 * them): the caller deletes them once it commits.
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
  return deleteCodeMapRows(trx, (query) =>
    query.whereIn(
      'id',
      older.map((row) => row.id),
    ),
  )
}
