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

/** One answer of the verdict route (or of a reopening), as the loop reads it. */
export type VerdictAnswer =
  | { kind: 'judged' }
  | { kind: 'refused'; status: number; code: string | null; reason: string | null }
  /** The request never got an answer (the network, or the owner stopped it). */
  | { kind: 'lost' }

/** What was already tried for the requirement being judged. */
export interface Attempt {
  /** A new sandbox was asked for this requirement. */
  reopened: boolean
  /** A busy session or a throttle was waited for. */
  retried: boolean
  /** A call that had too little time left was asked again. */
  timedOut: boolean
}

export const FRESH_ATTEMPT: Attempt = { reopened: false, retried: false, timedOut: false }

/** Why the loop stopped before the end of its list. */
export type StopReason =
  | 'cap_reached'
  | 'review_full'
  | 'passes_full'
  | 'ended'
  | 'expired'
  | 'provider_changed'
  | 'map_gone'
  | 'sandbox_gone'
  | 'busy'
  | 'out_of_time'
  | 'too_many_reviews'
  | 'provider'
  | 'failed'

/** Why a session could not be opened. */
export type OpenStop =
  'cap_below_call' | 'opening_busy' | 'rate_limited' | 'too_many_reviews' | 'not_opened'

/**
 * Why an item was passed over, the loop going on with the next one: a requirement with nothing to
 * read, or (a rule pass) a module with nothing to read or no longer in the session's map.
 */
export type SkipReason = 'no_links' | 'nothing_read' | 'module_not_found'

export type LoopStep =
  | { action: 'next' }
  | { action: 'skip'; why: SkipReason }
  /** A new sandbox for the session, then the same requirement again. */
  | { action: 'reopen' }
  /** Wait `BUSY_WAIT_MS`, then the same requirement again. */
  | { action: 'wait' }
  /** The same requirement again, at once. */
  | { action: 'again' }
  /** A new session (the old one is too old), then the same requirement again. */
  | { action: 'renew' }
  | { action: 'stop'; why: StopReason }

const STOP_CODES = new Set<string>([
  'cap_reached',
  'review_full',
  'passes_full',
  'ended',
  'map_gone',
  'provider_changed',
])

const SKIP_CODES = new Set<string>([
  'no_links',
  'nothing_read',
  'module_not_found',
] satisfies SkipReason[])

/** The answer of a failed call, read from its status and its body. */
export function refusedAnswer(status: number, body: unknown): VerdictAnswer {
  const value = (body ?? {}) as { error?: { code?: unknown }; reason?: unknown }
  const code = typeof value.error?.code === 'string' ? value.error.code : null
  const reason = typeof value.reason === 'string' ? value.reason : null
  return { kind: 'refused', status, code, reason }
}

/** A session too old: renewed once in a loop (`renewed`), then the loop stops. */
function expiredStep(renewed: boolean): LoopStep {
  return renewed ? { action: 'stop', why: 'expired' } : { action: 'renew' }
}

/** A busy session or a throttle: waited for once per requirement, then the loop stops. */
function busyStep(attempt: Attempt): LoopStep {
  return attempt.retried ? { action: 'stop', why: 'busy' } : { action: 'wait' }
}

/**
 * What the loop does after a verdict's answer: the next requirement, the same one again (a sandbox
 * gone is reopened once, a busy session or a throttle waited for once, a call short of time asked
 * again once, a session too old replaced once in the whole loop), this one passed over (nothing to
 * read for it), or the end of the loop (the cap, the session or its map gone, the provider changed
 * in Settings or failing: every next call would fail the same way, and a failed call still counts).
 */
export function nextStep(answer: VerdictAnswer, attempt: Attempt, renewed: boolean): LoopStep {
  if (answer.kind === 'judged') return { action: 'next' }
  if (answer.kind === 'lost') return { action: 'stop', why: 'failed' }
  const { status, code } = answer
  if (code === 'sandbox_gone')
    return attempt.reopened ? { action: 'stop', why: 'sandbox_gone' } : { action: 'reopen' }
  if (code === 'expired') return expiredStep(renewed)
  if (code === 'busy' || status === 429) return busyStep(attempt)
  if (code === 'out_of_time')
    return attempt.timedOut ? { action: 'stop', why: 'out_of_time' } : { action: 'again' }
  if (code !== null && SKIP_CODES.has(code)) return { action: 'skip', why: code as SkipReason }
  if (code !== null && STOP_CODES.has(code)) return { action: 'stop', why: code as StopReason }
  if (status === 502) return { action: 'stop', why: 'provider' }
  return { action: 'stop', why: 'failed' }
}

/**
 * What the loop does after asking a new sandbox: the requirement again once it answered, a new
 * session when this one is too old, a wait when another reopening runs, a stop when the account
 * holds too many live sessions elsewhere (never retried); else the sandbox is lost.
 */
export function reopenStep(answer: VerdictAnswer, attempt: Attempt, renewed: boolean): LoopStep {
  if (answer.kind === 'judged') return { action: 'again' }
  if (answer.kind === 'refused' && answer.code === 'too_many_reviews')
    return { action: 'stop', why: 'too_many_reviews' }
  if (answer.kind === 'refused' && answer.code === 'expired') return expiredStep(renewed)
  if (answer.kind === 'refused' && (answer.code === 'busy' || answer.status === 429))
    return busyStep(attempt)
  return { action: 'stop', why: 'sandbox_gone' }
}

/** The attempt after a step that tries the same requirement again. */
export function retriedAttempt(attempt: Attempt, step: LoopStep): Attempt {
  if (step.action === 'reopen') return { ...attempt, reopened: true }
  if (step.action === 'wait') return { ...attempt, retried: true }
  if (step.action === 'again') return { ...attempt, timedOut: true }
  // A new session holds a new sandbox: the requirement starts afresh there.
  if (step.action === 'renew') return FRESH_ATTEMPT
  return attempt
}

/**
 * Why a session could not be opened: a cap below one call, another opening of the account under
 * way, too many openings, too many live sessions in other projects (none is tried again: the
 * owner starts again), or anything else.
 */
export function openStop(answer: VerdictAnswer): OpenStop {
  if (answer.kind !== 'refused') return 'not_opened'
  if (answer.code === 'cap_below_call') return 'cap_below_call'
  if (answer.code === 'too_many_reviews') return 'too_many_reviews'
  if (answer.code === 'busy') return 'opening_busy'
  if (answer.status === 429) return 'rate_limited'
  return 'not_opened'
}

/**
 * Why the loop stops when the session replacing an expired one could not be opened: the cap has
 * too little left, the account holds too many live sessions, or the expiry itself.
 */
export function renewalStop(stop: OpenStop): StopReason {
  if (stop === 'cap_below_call') return 'cap_reached'
  if (stop === 'too_many_reviews') return 'too_many_reviews'
  return 'expired'
}

/**
 * The cap of the session that replaces an expired one: what the owner's cap has left, so that the
 * two sessions together never spend more than it; null when it is unpriced (capped in tokens).
 */
export function renewedCap(capUsd: number | undefined, spentUsd: number): number | undefined {
  if (capUsd === undefined) return undefined
  return Math.max(0, Math.floor((capUsd - spentUsd) * 100) / 100)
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
