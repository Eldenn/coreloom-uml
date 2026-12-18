import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import logger from '@adonisjs/core/services/logger'
import drive from '@adonisjs/drive/services/main'
import {
  type ArchitectureGraph,
  buildArchitectureGraph,
  type CodeMap as CodeMapValue,
  parseArchitectureGraph,
} from '@coreloom-uml/codemap'
import {
  CODE_GRAPH_LIMITS,
  CODE_GRAPH_STORAGE_FOLDER,
  CodeGraphFailure,
} from '#app/code-graphs/constants/code-graph'
import CodeMap from '#app/code-maps/models/code-map'
import { deleteCodeMapFiles, readCodeMapFile } from '#app/code-maps/services/code-map-storage'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

/** A map's code graph, or why it could not be built. */
export type CodeGraphResult = { graph: ArchitectureGraph } | { failure: CodeGraphFailure }

/**
 * The JSON to store of a graph, checked as it will be read back: its schema
 * (`parseArchitectureGraph`) and its size (`maxBytes`). Pure.
 */
export function checkedGraphJson(
  graph: ArchitectureGraph,
  maxBytes: number = CODE_GRAPH_LIMITS.inflatedBytes,
): { json: string } | { failure: CodeGraphFailure } {
  if (!parseArchitectureGraph(graph)) return { failure: CodeGraphFailure.Invalid }
  const json = JSON.stringify(graph)
  if (Buffer.byteLength(json) > maxBytes) return { failure: CodeGraphFailure.TooLarge }
  return { json }
}

/**
 * Computes a ready map's code graph (`buildArchitectureGraph`, no model), checks it as it will be
 * read back (`checkedGraphJson`), stores it gzipped beside the map and names it on the row, in
 * place of `replacing` (the stored graph that no longer reads) or of none. The row changes only if
 * it still names that one: of two graphs computed at once the first stays and the other file is
 * deleted, as is the file of a map deleted meanwhile. A graph refused is never stored: the row
 * records why (`graph_failure`) and the reason is logged.
 */
export async function computeCodeGraph(
  codeMap: CodeMap,
  map: CodeMapValue,
  replacing: string | null = null,
): Promise<CodeGraphResult> {
  const graph = buildArchitectureGraph(map)
  const checked = checkedGraphJson(graph)
  const query = CodeMap.query().where('id', codeMap.id)
  if (replacing === null) query.whereNull('graphKey')
  else query.where('graphKey', replacing)

  if ('failure' in checked) {
    logger.warn({ codeMapId: codeMap.id, reason: checked.failure }, 'code graph refused')
    const updated = await query.update({ graphKey: null, graphFailure: checked.failure })
    if (Number(updated[0] ?? 0) > 0) {
      codeMap.merge({ graphKey: null, graphFailure: checked.failure })
      await deleteCodeMapFiles([replacing])
    }
    return { failure: checked.failure }
  }

  const key = `${CODE_GRAPH_STORAGE_FOLDER}/${codeMap.projectId}/${randomUUID()}.json.gz`
  await drive.use().put(key, await gzipAsync(checked.json), { contentType: 'application/gzip' })
  const updated = await query.update({ graphKey: key, graphFailure: null })
  if (Number(updated[0] ?? 0) === 0) {
    await deleteCodeMapFiles([key])
  } else {
    codeMap.merge({ graphKey: key, graphFailure: null })
    await deleteCodeMapFiles([replacing])
  }
  return { graph }
}

/** A stored graph, checked and bounded; null when it is gone or no longer reads (logged). */
async function readCodeGraphFile(
  codeMapId: number,
  key: string,
): Promise<ArchitectureGraph | null> {
  try {
    const bytes = await drive.use().getBytes(key)
    const json = await gunzipAsync(bytes, { maxOutputLength: CODE_GRAPH_LIMITS.inflatedBytes })
    const graph = parseArchitectureGraph(JSON.parse(json.toString('utf8')))
    if (!graph) logger.warn({ codeMapId, reason: 'schema' }, 'stored code graph does not read')
    return graph
  } catch (error) {
    logger.warn(
      { codeMapId, reason: error instanceof Error ? error.name : 'unknown' },
      'stored code graph does not read',
    )
    return null
  }
}

/** The computations under way on a read, by map: N reads of a map without a graph build it once. */
const computing = new Map<number, Promise<CodeGraphResult>>()

/**
 * The code graph of a ready map: the stored one or, when there is none (a map stored before the
 * graph existed, or while `code-graph` was off for its owner) or it no longer reads, computed
 * again from the map and stored, once at a time per map in this process. A graph refused before
 * (`graph_failure`) is answered as such, never computed again.
 */
export async function codeGraphOf(
  codeMap: CodeMap & { storageKey: string },
): Promise<CodeGraphResult> {
  if (codeMap.graphFailure) return { failure: codeMap.graphFailure }
  const stored = codeMap.graphKey ? await readCodeGraphFile(codeMap.id, codeMap.graphKey) : null
  if (stored) return { graph: stored }

  const running = computing.get(codeMap.id)
  if (running) return running
  const started = (async () =>
    computeCodeGraph(codeMap, await readCodeMapFile(codeMap.storageKey), codeMap.graphKey))()
  computing.set(codeMap.id, started)
  try {
    return await started
  } finally {
    computing.delete(codeMap.id)
  }
}
