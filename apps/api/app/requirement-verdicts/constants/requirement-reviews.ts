import { REQUIREMENT_VERDICT_LIMITS, REQUIREMENT_VERDICTS } from '@coreloom-uml/llm'
import { REQUIREMENT_LIMITS } from '#app/requirements/constants/requirement'

/**
 * Bounds of a requirement review session. PENDING THE OWNER'S DECISION: every figure here is a
 * first proposal, kept in one place so that it is easy to change.
 * - `idleMs`: the session's one sandbox stays awake this long after its last use (E2B kills it
 *   by itself then: `onTimeout: 'kill'`; `PruneRequirementReviewSandboxesJob` kills what a dead
 *   process left recorded).
 * - `cloneTimeoutMs`: the clone of the commit, done once per session (opening or reopening it),
 *   in the request that opens it: far under the 100 s the proxy allows one request.
 * - `bytesPerRequirement`, `filesPerRequirement`: the source one verdict reads at most (the
 *   numbered lines as sent).
 * - `requirementsPerReview`: verdict calls one session makes at most.
 * - `outputTokens`: what one call may answer at most.
 */
export const REQUIREMENT_REVIEW_LIMITS = {
  idleMs: 600_000,
  cloneTimeoutMs: 30_000,
  bytesPerRequirement: 64_000,
  filesPerRequirement: 8,
  requirementsPerReview: REQUIREMENT_LIMITS.perProject,
  outputTokens: 2_000,
} as const

/**
 * What a session may spend. PENDING THE OWNER'S DECISION. A priced provider (`priceOf` of the
 * convention tests: `EVAL_PRICES`, a subscription priced as its provider's key, a model not
 * listed as its provider's most expensive) is capped in US dollars, `defaultUsd` unless the owner
 * picks another within `minUsd` and `maxUsd`; a kind with no price table (`ollama`,
 * `openai-compatible`) is capped at `unpricedTokens` tokens instead.
 */
export const REQUIREMENT_REVIEW_CAP = {
  defaultUsd: 5,
  minUsd: 0.5,
  maxUsd: 50,
  unpricedTokens: 2_000_000,
} as const

/** The metadata of a session's sandbox on E2B: what it is for. */
export const REQUIREMENT_REVIEW_SANDBOX_METADATA = { purpose: 'requirement-review' } as const

/** The sweep of the sandboxes of idle or ended sessions (`node ace assistant:setup`). */
export const REQUIREMENT_REVIEW_PRUNE_SCHEDULE = {
  key: 'requirement-review-sandboxes-prune',
  pattern: '*/10 * * * *',
} as const

/** One verdict call at a time per session: the Redis slot lives at most this long. */
export const REQUIREMENT_REVIEW_LOCK_SECONDS = 120

export { REQUIREMENT_VERDICT_LIMITS, REQUIREMENT_VERDICTS }

/** The owner's resolution of a verdict, as for a finding of a review. */
export const RequirementVerdictResolution = {
  Open: 'open',
  Done: 'done',
  Dismissed: 'dismissed',
} as const
export type RequirementVerdictResolution =
  (typeof RequirementVerdictResolution)[keyof typeof RequirementVerdictResolution]
export const REQUIREMENT_VERDICT_RESOLUTIONS = Object.values(RequirementVerdictResolution)

/** Why a review route refuses (the `code` of the error). */
export const RequirementReviewRefusal = {
  /** The project has no ready code map. */
  NoMap: 'no_map',
  /** The newest map names no GitHub repository. */
  NoRepository: 'no_repository',
  /** The newest map has no commit id. */
  NoCommit: 'no_commit',
  /** The repository could not be cloned at the commit, or E2B started no sandbox. */
  Unavailable: 'sandbox_unavailable',
  /** The session's sandbox is gone (ended by E2B, killed): reopen it. */
  SandboxGone: 'sandbox_gone',
  /** Another verdict of the session is running. */
  Busy: 'busy',
  /** The next call could pass the session's cap. */
  CapReached: 'cap_reached',
  /** The session made `requirementsPerReview` calls. */
  ReviewFull: 'review_full',
  /** The session is ended. */
  Ended: 'ended',
  /** The map the session reads was deleted. */
  MapGone: 'map_gone',
  /** The requirement has no confirmed link to a node of the session's map. */
  NoLinks: 'no_links',
  /** No file of its linked nodes could be read at the commit. */
  NothingRead: 'nothing_read',
} as const
export type RequirementReviewRefusal =
  (typeof RequirementReviewRefusal)[keyof typeof RequirementReviewRefusal]
