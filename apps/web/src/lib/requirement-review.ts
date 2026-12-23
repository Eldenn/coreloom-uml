// What the requirement verdicts screen decides by itself: how a verdict reads in a finding card,
// the order of links and verdicts, and the money and tokens of the estimate. Pure functions, kept
// apart from the hooks (`requirement-verdicts.ts`) so they run in Node unit tests.

/** What a verdict says of a requirement (`REQUIREMENT_VERDICTS` of `@coreloom-uml/llm`). */
export type VerdictValue = 'met' | 'partial' | 'not_met' | 'undecidable'

/** A verdict as coreloom-ui's `FindingCard` shows its status. */
export const VERDICT_STATUS = {
  met: 'ok',
  partial: 'warning',
  not_met: 'error',
  undecidable: 'unknown',
} as const satisfies Record<VerdictValue, 'ok' | 'warning' | 'error' | 'unknown'>

/** The colour that goes with a verdict's words. */
export const VERDICT_TONE = {
  met: 'text-success',
  partial: 'text-warning',
  not_met: 'text-destructive',
  undecidable: 'text-muted-foreground',
} as const

/** A link's state, in the order the list shows them. */
export const LINK_STATE_ORDER = { confirmed: 0, proposed: 1, dismissed: 2 } as const

/** An amount in US dollars, for the reader's language. */
export function formatUsd(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

/** A count of tokens, for the reader's language. */
export function formatTokens(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value)
}

export type CapProblem = 'missing' | 'low' | 'high'

/** Why a cap typed by the owner cannot be sent (the API's `capUsd` bounds), or null. */
export function capProblem(value: number | null, min: number, max: number): CapProblem | null {
  if (value === null || !Number.isFinite(value)) return 'missing'
  if (value < min) return 'low'
  if (value > max) return 'high'
  return null
}

/** "src/a.ts:12-30", or "src/a.ts:12" for one line: a place at the verdict's commit. */
export function evidencePlace(evidence: { path: string; fromLine: number; toLine: number }) {
  return evidence.fromLine === evidence.toLine
    ? `${evidence.path}:${String(evidence.fromLine)}`
    : `${evidence.path}:${String(evidence.fromLine)}-${String(evidence.toLine)}`
}

/** A commit as people read it: its first seven characters. */
export function shortCommit(commit: string): string {
  return commit.slice(0, 7)
}

/**
 * Where a linked node is: its path and line, its code key when it has no path, and the key with
 * `gone` when the newest map no longer has it.
 */
export function linkPlace(
  link: { codeKey: string; node: { path: string | null; line: number | null } | null },
  gone: string,
): string {
  if (!link.node) return `${link.codeKey} · ${gone}`
  if (link.node.path === null) return link.codeKey
  return link.node.line === null ? link.node.path : `${link.node.path}:${String(link.node.line)}`
}

/**
 * The comment a finding card shows for a verdict: the model's comment, then what is missing for
 * a partly met requirement, one item a line (the card keeps line breaks, as plain text).
 */
export function verdictComment(comment: string, missing: readonly string[], title: string): string {
  const items = missing.map((item) => `• ${item}`)
  if (items.length === 0) return comment
  return [comment, `${title}\n${items.join('\n')}`].filter((part) => part !== '').join('\n\n')
}

/** Links in the order they are shown: confirmed, then proposed, then dismissed, then by name. */
export function sortLinks<T extends { state: keyof typeof LINK_STATE_ORDER; codeKey: string }>(
  links: readonly T[],
): T[] {
  return [...links].sort(
    (a, b) =>
      LINK_STATE_ORDER[a.state] - LINK_STATE_ORDER[b.state] || a.codeKey.localeCompare(b.codeKey),
  )
}

const RESOLUTION_RANK = { open: 0, done: 1, dismissed: 2 } as const

/** Verdicts in the order they are shown: open first, stale first among them, then the newest. */
export function sortVerdicts<
  T extends { resolution: keyof typeof RESOLUTION_RANK; stale: boolean; updatedAt: string },
>(verdicts: readonly T[]): T[] {
  return [...verdicts].sort(
    (a, b) =>
      RESOLUTION_RANK[a.resolution] - RESOLUTION_RANK[b.resolution] ||
      Number(b.stale) - Number(a.stale) ||
      b.updatedAt.localeCompare(a.updatedAt),
  )
}
