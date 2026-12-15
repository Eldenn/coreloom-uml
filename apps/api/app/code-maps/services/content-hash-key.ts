import { createHmac, hkdfSync } from 'node:crypto'
import type { CodeMap } from '@coreloom-uml/codemap'
import { CONTENT_HASH_KEY_PURPOSE } from '#app/code-maps/constants/code-map'
import { appKey } from '#config/app'

/** Bytes of a project's content-hash key. */
const KEY_BYTES = 32

/**
 * The project's content-hash key: `HKDF-SHA256(APP_KEY, info = "code-map-hash:<projectId>")`.
 * It never leaves the API: no sandbox and no CLI holds it.
 */
function projectHashKey(projectId: number): Buffer {
  return Buffer.from(
    hkdfSync(
      'sha256',
      appKey.release(),
      Buffer.alloc(0),
      `${CONTENT_HASH_KEY_PURPOSE}${String(projectId)}`,
      KEY_BYTES,
    ),
  )
}

/**
 * The map with every `contentHash` replaced by `HMAC-SHA256(projectKey, contentHash)`, in hex:
 * what is stored is never the sha256 the extractor computed, so a stored hash cannot confirm a
 * guessed text offline, nor tell that two tenants hold the same file. Maps of one project stay
 * comparable with each other (same input, same key), whichever way they came in: every map goes
 * through `storeCodeMapFile`, which calls this once. Never call it on a stored map.
 */
export function keyContentHashes(projectId: number, map: CodeMap): CodeMap {
  if (!map.nodes.some((node) => node.contentHash !== undefined)) return map
  const key = projectHashKey(projectId)
  return {
    ...map,
    nodes: map.nodes.map((node) =>
      node.contentHash === undefined
        ? node
        : {
            ...node,
            contentHash: createHmac('sha256', key).update(node.contentHash).digest('hex'),
          },
    ),
  }
}
