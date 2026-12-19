// What the requirement verdicts screen decides by itself: how the browser's review loop goes on
// after each answer of `POST /requirement-reviews/:id/verdicts`, how a verdict reads in a finding
// card, and the money and tokens of the estimate. Pure functions, kept apart from the hooks
// (`requirement-verdicts.ts`) so they run in Node unit tests.

/** What a verdict says of a requirement (`REQUIREMENT_VERDICTS` of `@coreloom-uml/llm`). */
export type VerdictValue = 'met' | 'partial' | 'not_met' | 'undecidable'

/** A verdict as coreloom-ui's `FindingCard` shows its status. */
export const VERDICT_STATUS = {
  met: 'ok',
  partial: 'warning',
  not_met: 'error',
  undecidable: 'unknown',
} as const satisfies Record<VerdictValue, 'ok' | 'warning' | 'error' | 'unknown'>

/** A link's state, in the order the list shows them. */
export const LINK_STATE_ORDER = { confirmed: 0, proposed: 1, dismissed: 2 } as const

/** How long the loop waits before it tries a requirement again after `busy` (or a 429). */
export const BUSY_WAIT_MS = 3000

/** One answer of the verdict route, as the loop reads it. */
export type VerdictAnswer =
  | { kind: 'judged' }
  | { kind: 'refused'; status: number; code: string | null; reason: string | null }
  /** The request never got an answer (the network, or the owner stopped it). */
  | { kind: 'lost' }

/** What was already tried for the requirement being judged. */
export interface Attempt {
  reopened: boolean
  retried: boolean
}

export const FRESH_ATTEMPT: Attempt = { reopened: false, retried: false }

/** Why the loop stopped before the end of its list. */
export type StopReason =
  | 'cap_reached'
  | 'review_full'
  | 'ended'
  | 'map_gone'
  | 'sandbox_gone'
  | 'busy'
  | 'provider'
  | 'failed'

/** Why a requirement was passed over, the loop going on with the next one. */
export type SkipReason = 'no_links' | 'nothing_read'

export type LoopStep =
  | { action: 'next' }
  | { action: 'skip'; why: SkipReason }
  /** A new sandbox for the session, then the same requirement again. */
  | { action: 'reopen' }
  /** Wait `BUSY_WAIT_MS`, then the same requirement again. */
  | { action: 'wait' }
  | { action: 'stop'; why: StopReason }

const STOP_CODES = new Set<string>(['cap_reached', 'review_full', 'ended', 'map_gone'])

/** The answer of a failed call, read from its status and its body. */
export function refusedAnswer(status: number, body: unknown): VerdictAnswer {
  const value = (body ?? {}) as { error?: { code?: unknown }; reason?: unknown }
  const code = typeof value.error?.code === 'string' ? value.error.code : null
  const reason = typeof value.reason === 'string' ? value.reason : null
  return { kind: 'refused', status, code, reason }
}

/**
 * What the loop does after an answer: the next requirement, the same one again (a sandbox gone is
 * reopened once, a busy session or a throttle waited for once), this one passed over (nothing to
 * read for it), or the end of the loop (the cap, the session or its map gone, the provider failing:
 * every next call would fail the same way, and a failed call still counts against the cap).
 */
export function nextStep(answer: VerdictAnswer, attempt: Attempt): LoopStep {
  if (answer.kind === 'judged') return { action: 'next' }
  if (answer.kind === 'lost') return { action: 'stop', why: 'failed' }
  const { status, code } = answer
  if (code === 'sandbox_gone')
    return attempt.reopened ? { action: 'stop', why: 'sandbox_gone' } : { action: 'reopen' }
  if (code === 'busy' || status === 429)
    return attempt.retried ? { action: 'stop', why: 'busy' } : { action: 'wait' }
  if (code === 'no_links' || code === 'nothing_read') return { action: 'skip', why: code }
  if (code !== null && STOP_CODES.has(code)) return { action: 'stop', why: code as StopReason }
  if (status === 502) return { action: 'stop', why: 'provider' }
  return { action: 'stop', why: 'failed' }
}

/** The attempt after a step that tries the same requirement again. */
export function retriedAttempt(attempt: Attempt, step: LoopStep): Attempt {
  if (step.action === 'reopen') return { ...attempt, reopened: true }
  if (step.action === 'wait') return { ...attempt, retried: true }
  return attempt
}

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

/** Whether the most a review of `count` requirements may cost fits in the cap. */
export function fitsInCap(totalUsd: number | null, capUsd: number | null): boolean {
  return totalUsd === null || capUsd === null || totalUsd <= capUsd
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
