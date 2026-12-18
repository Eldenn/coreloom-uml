import type { CodeGraphFailure } from '#app/code-graphs/constants/code-graph'
import { codeGraphRoutesEnabled } from '#app/code-graphs/services/code-graph-flag'
import { CodeMapStatus } from '#app/code-maps/constants/code-map'
import type CodeMap from '#app/code-maps/models/code-map'
import { findOwnedCodeMap } from '#app/code-maps/services/owned-code-map'
import type User from '#app/users/models/user'

export type ReadyCodeMap = CodeMap & { storageKey: string }

export const CODE_MAP_NOT_READY = { error: { message: 'This code map is not ready' } } as const

/** The 409 body of a graph refused before it was stored. */
export function graphRefused(reason: CodeGraphFailure) {
  return { error: { message: 'The code graph of this map could not be built', reason } }
}

/**
 * The map a code graph route reads: `off` while `code-maps` or `code-graph` is off for the caller
 * (404), `not_found` when it is not theirs (404), `not_ready` while it has no file yet (409).
 */
export async function readyCodeMap(
  id: number,
  user: User,
): Promise<ReadyCodeMap | 'off' | 'not_found' | 'not_ready'> {
  if (!(await codeGraphRoutesEnabled(user))) return 'off'
  const codeMap = await findOwnedCodeMap(id, user)
  if (!codeMap) return 'not_found'
  if (codeMap.status !== CodeMapStatus.Ready || !codeMap.storageKey) return 'not_ready'
  return codeMap as ReadyCodeMap
}
