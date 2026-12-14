import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import drive from '@adonisjs/drive/services/main'
import {
  type CodeMap,
  type CodeMapV1,
  detectEntryPoints,
  upgradeCodeMap,
} from '@coreloom-uml/codemap'
import { CODE_MAP_LIMITS, CODE_MAP_STORAGE_FOLDER } from '#app/code-maps/constants/code-map'
import { keyContentHashes } from '#app/code-maps/services/content-hash-key'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

/** The first two bytes of every gzip stream. */
export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b
}

/**
 * Inflates gzip bytes, refusing to produce more than `CODE_MAP_LIMITS.inflatedBytes` (a small
 * file that inflates to gigabytes must not reach memory). Null when it is not valid gzip or too
 * large once inflated.
 */
export async function inflate(bytes: Uint8Array): Promise<Buffer | null> {
  try {
    return await gunzipAsync(bytes, { maxOutputLength: CODE_MAP_LIMITS.inflatedBytes })
  } catch {
    return null
  }
}

/**
 * Stores a checked map, gzipped, under a new key in the project's folder: the one way a map
 * reaches storage (upload and GitHub import). Its content hashes are keyed for the project
 * first (`keyContentHashes`), so none is stored as it was sent.
 */
export async function storeCodeMapFile(projectId: number, map: CodeMap): Promise<string> {
  const key = `${CODE_MAP_STORAGE_FOLDER}/${projectId}/${randomUUID()}.json.gz`
  const bytes = await gzipAsync(JSON.stringify(keyContentHashes(projectId, map)))
  await drive.use().put(key, bytes, { contentType: 'application/gzip' })
  return key
}

/**
 * Reads a stored map back, as the current version of the format: it was checked with
 * `parseCodeMap` before it was stored, and a map stored as version 1 is upgraded in memory
 * (`upgradeCodeMap`), never rewritten in Drive.
 */
export async function readCodeMapFile(key: string): Promise<CodeMap> {
  const bytes = await drive.use().getBytes(key)
  const json = await gunzipAsync(bytes, { maxOutputLength: CODE_MAP_LIMITS.inflatedBytes })
  return upgradeCodeMap(JSON.parse(json.toString('utf8')) as CodeMap | CodeMapV1)
}

/**
 * A stored map with its entry points found again by today's rules, so that every reader (the
 * summary, the processes, the proposals) sees the same ones, even for a map stored before a rule
 * was added.
 */
export async function readDetectedCodeMap(key: string): Promise<CodeMap> {
  return detectEntryPoints(await readCodeMapFile(key))
}

/** Every file of a map in Drive: the map, and its code graph once computed. */
export function codeMapFileKeys(codeMap: {
  storageKey: string | null
  graphKey: string | null
}): (string | null)[] {
  return [codeMap.storageKey, codeMap.graphKey]
}

/** Deletes stored maps; one already gone is not an error (the row is the source of truth). */
export async function deleteCodeMapFiles(keys: readonly (string | null)[]): Promise<void> {
  const disk = drive.use()
  await Promise.all(
    keys
      .filter((key): key is string => key !== null)
      .map((key) => disk.delete(key).catch(() => {})),
  )
}
