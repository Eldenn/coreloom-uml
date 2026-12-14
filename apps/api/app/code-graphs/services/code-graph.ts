import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import drive from '@adonisjs/drive/services/main'
import {
  type ArchitectureGraph,
  buildArchitectureGraph,
  type CodeMap as CodeMapValue,
  parseArchitectureGraph,
} from '@coreloom-uml/codemap'
import { CODE_GRAPH_LIMITS, CODE_GRAPH_STORAGE_FOLDER } from '#app/code-graphs/constants/code-graph'
import CodeMap from '#app/code-maps/models/code-map'
import { deleteCodeMapFiles, readCodeMapFile } from '#app/code-maps/services/code-map-storage'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

/**
 * Computes a ready map's code graph (`buildArchitectureGraph`, no model), stores it gzipped beside
 * the map and names it on the row, in place of `replacing` (the stored graph that no longer reads)
 * or of none. The row changes only if it still names that one: of two graphs computed at once
 * (the map's arrival and a first read) the first stays and the other file is deleted, as is the
 * file of a map deleted meanwhile. Answers the graph.
 */
export async function computeCodeGraph(
  codeMap: CodeMap,
  map: CodeMapValue,
  replacing: string | null = null,
): Promise<ArchitectureGraph> {
  const graph = buildArchitectureGraph(map)
  const key = `${CODE_GRAPH_STORAGE_FOLDER}/${codeMap.projectId}/${randomUUID()}.json.gz`
  await drive.use().put(key, await gzipAsync(JSON.stringify(graph)), {
    contentType: 'application/gzip',
  })
  const query = CodeMap.query().where('id', codeMap.id)
  if (replacing === null) query.whereNull('graphKey')
  else query.where('graphKey', replacing)
  const updated = await query.update({ graphKey: key })
  if (Number(updated[0] ?? 0) === 0) {
    await deleteCodeMapFiles([key])
  } else {
    codeMap.graphKey = key
    await deleteCodeMapFiles([replacing])
  }
  return graph
}

/** A stored graph, checked and bounded; null when it is gone or no longer reads. */
async function readCodeGraphFile(key: string): Promise<ArchitectureGraph | null> {
  try {
    const bytes = await drive.use().getBytes(key)
    const json = await gunzipAsync(bytes, { maxOutputLength: CODE_GRAPH_LIMITS.inflatedBytes })
    return parseArchitectureGraph(JSON.parse(json.toString('utf8')))
  } catch {
    return null
  }
}

/**
 * The code graph of a ready map: the stored one or, when there is none (a map stored before the
 * graph existed, or while `code-graph` was off for its owner) or it no longer reads, computed
 * again from the map and stored.
 */
export async function codeGraphOf(
  codeMap: CodeMap & { storageKey: string },
): Promise<ArchitectureGraph> {
  const stored = codeMap.graphKey ? await readCodeGraphFile(codeMap.graphKey) : null
  if (stored) return stored
  return computeCodeGraph(codeMap, await readCodeMapFile(codeMap.storageKey), codeMap.graphKey)
}
