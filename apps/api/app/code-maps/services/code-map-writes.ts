import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { DatabaseQueryBuilderContract } from '@adonisjs/lucid/types/querybuilder'
import type CodeMap from '#app/code-maps/models/code-map'
import { deleteCodeMapFiles } from '#app/code-maps/services/code-map-storage'

/**
 * Deletes the `code_maps` rows `scope` narrows (in `client`: a transaction or the pool) and answers
 * the keys of their files in Drive (each map's, and its graph's) as the deletion itself saw them
 * (`RETURNING`): a graph a first read stores while the rows are deleted is either named here or
 * finds no row and deletes its own file (`computeCodeGraph`); it is never left behind.
 */
export async function deleteCodeMapRows(
  client: QueryClientContract,
  scope: (query: DatabaseQueryBuilderContract) => void,
): Promise<(string | null)[]> {
  const query = client.from('code_maps')
  scope(query)
  const rows = (await query.delete().returning(['storage_key', 'graph_key'])) as {
    storage_key: string | null
    graph_key: string | null
  }[]
  return rows.flatMap((row) => [row.storage_key, row.graph_key])
}

/**
 * `DELETE /code-maps/:id`: the row (its proposed diagrams go with it; the diagrams' links stay,
 * they outlive maps), in `client` when given. Answers the deletion of its files (the map and its
 * graph), to run once the row is gone for good: a file cannot be rolled back.
 */
export async function deleteCodeMap(
  codeMap: CodeMap,
  client?: TransactionClientContract,
): Promise<() => Promise<void>> {
  const keys = await deleteCodeMapRows(client ?? db.connection(), (query) =>
    query.where('id', codeMap.id),
  )
  return () => deleteCodeMapFiles(keys)
}
