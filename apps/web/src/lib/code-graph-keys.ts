// The query keys of a map's code graph, apart from its hooks (`lib/code-graph.ts`), and the
// invalidation of its opened nodes: every write that changes what a node's badge says (a code
// link, an element renamed, re-keyed or deleted, from its sheet or through a linked view) calls
// it, including from modules `lib/code-graph.ts` itself reaches (the architectures), so this
// module imports nothing that leads back to them.
import type { QueryClient } from '@tanstack/react-query'

import { codeMapKeys } from '@/lib/code-map-keys'

export const codeGraphKeys = {
  graph: (mapId: number) => [...codeMapKeys.detail(mapId), 'graph'] as const,
  level: (mapId: number, key: string) =>
    [...codeMapKeys.detail(mapId), 'graph', 'node', key] as const,
  texts: (mapId: number) => [...codeMapKeys.detail(mapId), 'graph', 'texts'] as const,
  /** Outside `code-maps`: the code is never kept, so nothing invalidates or refetches it. */
  source: (mapId: number, path: string, from: number | null, to: number | null) =>
    ['code-source', mapId, path, from, to] as const,
}

/** The shape of an opened node's key, any map and any node: `codeGraphKeys.level`. */
const NODE_KEY = codeGraphKeys.level(0, '')
const NODE_MAP_AT = codeMapKeys.detail(0).length - 1

/** Whether a query key is an opened node of the code graph, of any map. */
export function isGraphNodeKey(key: readonly unknown[]): boolean {
  if (key.length !== NODE_KEY.length) return false
  return key.every((part, index) => {
    if (index === NODE_MAP_AT) return typeof part === 'number'
    if (index === NODE_KEY.length - 1) return typeof part === 'string'
    return part === NODE_KEY[index]
  })
}

/**
 * Reads again every opened node of every map: a node names the model element whose code links
 * cover it (its badge: label and key), which a map's being read once does not follow.
 */
export function invalidateGraphNodes(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ predicate: (query) => isGraphNodeKey(query.queryKey) })
}
