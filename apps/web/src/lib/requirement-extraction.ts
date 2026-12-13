// Requirements proposed from a document the owner picks: the document cut in parts the browser
// sends one at a time, and the proposals of every part gathered once each. Pure helpers, kept
// apart from the hooks (`design-records.ts`) so they run in Node unit tests.
import type { client } from '@/lib/client'

export type RequirementProposal = Awaited<
  ReturnType<typeof client.api.projects.requirements.extractions.store>
>['proposals'][number]

/** Same limits as the API (`REQUIREMENT_EXTRACTION_LIMITS` in `packages/llm`). */
export const REQUIREMENT_EXTRACTION_LIMITS = {
  /** Characters of one part: what one request carries. */
  partLength: 15_000,
  /** Parts of one document, one request each. */
  parts: 20,
  /** Longest document name the API takes. */
  documentNameLength: 200,
} as const

/** The longest document read: every part full. */
export const DOCUMENT_MAX_LENGTH =
  REQUIREMENT_EXTRACTION_LIMITS.partLength * REQUIREMENT_EXTRACTION_LIMITS.parts

/** The file types the dialog takes: Markdown or plain text, read as text, and PDF. */
export const DOCUMENT_ACCEPT = '.md,.markdown,.txt,.pdf'

/**
 * Cuts a document in parts of at most `size` characters, at a line break when the second half of
 * a part holds one, as the API's `splitText` does: a part is never cut short for a far break.
 */
export function splitDocument(
  text: string,
  size: number = REQUIREMENT_EXTRACTION_LIMITS.partLength,
): string[] {
  const parts: string[] = []
  let start = 0
  while (start < text.length) {
    let end = Math.min(start + size, text.length)
    if (end < text.length) {
      const lineBreak = text.lastIndexOf('\n', end - 1)
      if (lineBreak > start + size / 2) end = lineBreak + 1
    }
    parts.push(text.slice(start, end))
    start = end
  }
  return parts
}

/**
 * The parts of a document to send, or `null` when it holds more than the API takes: longer than
 * every part full, or needing more parts once cut at line breaks.
 */
export function documentParts(text: string): string[] | null {
  if (text.length > DOCUMENT_MAX_LENGTH) return null
  const parts = splitDocument(text)
  return parts.length > REQUIREMENT_EXTRACTION_LIMITS.parts ? null : parts
}

/** The document name the API takes: none when empty, cut at its limit. */
export function documentName(fileName: string): string | null {
  const name = fileName.trim().slice(0, REQUIREMENT_EXTRACTION_LIMITS.documentNameLength).trim()
  return name === '' ? null : name
}

/**
 * The key two statements share when they say the same, as the API compares them within a part:
 * case, quotes, dashes, spacing and punctuation set aside.
 */
export function statementKey(statement: string): string {
  return statement
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033\u00AB\u00BB]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/**
 * Adds the proposals of one part to those already listed, skipping any whose statement was seen
 * before in this document (listed, accepted or dismissed): the API only compares within a part
 * and against the stored requirements. Answers the new list, the keys seen and how many were
 * skipped.
 */
export function mergeProposals<P extends { statement: string }>(
  listed: readonly P[],
  seen: ReadonlySet<string>,
  incoming: readonly P[],
): { listed: P[]; seen: Set<string>; repeated: number } {
  const next = [...listed]
  const keys = new Set(seen)
  let repeated = 0
  for (const proposal of incoming) {
    const key = statementKey(proposal.statement)
    if (keys.has(key)) {
      repeated += 1
      continue
    }
    keys.add(key)
    next.push(proposal)
  }
  return { listed: next, seen: keys, repeated }
}

/** One minute: the window of the API's throttle on model calls. */
export const RATE_LIMIT_FALLBACK_MS = 60_000

/**
 * How long to wait after a 429, from its `Retry-After` header (seconds or an HTTP date); a minute
 * when the browser cannot read it or it makes no sense.
 */
export function retryAfterMs(header: string | null, now: number = Date.now()): number {
  if (header === null || header.trim() === '') return RATE_LIMIT_FALLBACK_MS
  const value = header.trim()
  if (/^\d+$/.test(value)) return Math.min(Number(value) * 1000, RATE_LIMIT_FALLBACK_MS * 2)
  const date = Date.parse(value)
  if (Number.isNaN(date)) return RATE_LIMIT_FALLBACK_MS
  return Math.min(Math.max(0, date - now), RATE_LIMIT_FALLBACK_MS * 2)
}
