import { createHash } from 'node:crypto'
import { EXTRACT_LIMITS } from './limits.ts'

/**
 * A node's `contentHash`: the sha256 of its own text (a file's UTF-8 text without a byte order
 * mark, or a declaration's span in it), lower-case hex. Decision O18: a text shorter than
 * `EXTRACT_LIMITS.hashMinBytes` gets none, since the sha256 of a short span (a one-line
 * constant, a tiny file) can be found back by trying the few texts it can hold. A key per
 * repository (an HMAC) was the other way: it would need a secret in the import's sandbox, after
 * graphify read the repository there, and the same secret in every developer's CLI, so two maps
 * stay comparable; the threshold needs neither, and keeps hashes comparable across machines.
 */
export function contentHash(
  text: string,
  minBytes: number = EXTRACT_LIMITS.hashMinBytes,
): string | undefined {
  if (Buffer.byteLength(text, 'utf8') < minBytes) return undefined
  return createHash('sha256').update(text, 'utf8').digest('hex')
}
