import { REQUIREMENT_VERDICT_LIMITS, REQUIREMENT_VERDICTS } from '@coreloom-uml/llm'
import {
  REQUIREMENT_LIMITS,
  type RequirementPriority,
} from '#app/requirements/constants/requirement'

/**
 * Bounds of a requirement review session. PENDING THE OWNER'S DECISION: every figure here is a
 * first proposal, kept in one place so that it is easy to change.
 * - `idleMs`: the session's one sandbox stays awake this long after its last use (E2B kills it
 *   by itself then: `onTimeout: 'kill'`; `PruneRequirementReviewSandboxesJob` kills what a dead
 *   process left recorded, and the sandboxes no row records).
 * - `maxAgeMs`: a session is refused past this age (409 `expired`): the browser opens a new one,
 *   which asks GitHub again whether the owner still reads the repository.
 * - `cloneTimeoutMs`: the clone of the commit, done once per session (opening or reopening it),
 *   in the request that opens it: far under the 100 s the proxy allows one request.
 * - `bytesPerRequirement`, `filesPerRequirement`: the source one verdict reads at most (the
 *   numbered lines as sent, gap markers included).
 * - `requirementsPerReview`: verdict calls one session makes at most.
 * - `outputTokens`: what one call may answer at most.
 * - `deadlineMs`: what one verdict request may take from its start, under the proxy's 100 s; the
 *   model's timeout is what is left of it minus `postCallMs` (the writes after the call; 70 s at
 *   most), and no call starts with less than `minCallMs` for it (`out_of_time`).
 *   `resumeTimeoutMs` and `readTimeoutMs` bound the sandbox's steps on that path.
 * - `opensPerMinute`, `opensPerHour`: runs an account starts, each opening a session (a GitHub
 *   token, a sandbox and a clone), one opening at a time.
 * - `sandboxesPerAccount`: sessions of one account holding a live sandbox (used within `idleMs`)
 *   at once; opening or reopening one more is refused (`too_many_reviews`).
 */
export const REQUIREMENT_REVIEW_LIMITS = {
  idleMs: 600_000,
  maxAgeMs: 3_600_000,
  cloneTimeoutMs: 30_000,
  bytesPerRequirement: 64_000,
  filesPerRequirement: 8,
  requirementsPerReview: REQUIREMENT_LIMITS.perProject,
  outputTokens: 2_000,
  deadlineMs: 90_000,
  minCallMs: 15_000,
  postCallMs: 10_000,
  resumeTimeoutMs: 10_000,
  readTimeoutMs: 10_000,
  opensPerMinute: 6,
  opensPerHour: 30,
  sandboxesPerAccount: 3,
} as const

/**
 * What one call may send, from which its bound is derived (`VERDICT_CALL_BOUND`): the
 * requirement's texts at the lengths a requirement may have, the source and its files.
 */
export const VERDICT_PROMPT_BOUNDS = {
  statementChars: REQUIREMENT_LIMITS.statementLength,
  measureChars: REQUIREMENT_LIMITS.measureLength,
  sourceBytes: REQUIREMENT_REVIEW_LIMITS.bytesPerRequirement,
  files: REQUIREMENT_REVIEW_LIMITS.filesPerRequirement,
} as const

/**
 * Bounds of a pass that proposes the rules one business module's code applies (one call of the
 * owner's model, in a review session, under its cap). PENDING THE OWNER'S DECISION, like the
 * figures above.
 * - `files`, `bytes`: the source one pass reads at most (the module's validators, guards, routes
 *   and jobs, numbered lines as sent, gap markers included).
 * - `nodes`: nodes of the module named in the prompt (those of a file sent) at most.
 * - `rules`: rules kept from one answer; `statementLength`: the longest the creation route takes.
 * - `outputTokens`: what one call may answer at most.
 * - `modulesPerReview`: rule passes one session makes at most, counted apart from its verdicts
 *   (`rule_passes`; past it a pass is refused `passes_full`, which ends its run `failed`,
 *   `error`: a run names at most that many modules), under the same cap.
 */
export const RULE_PASS_LIMITS = {
  files: 8,
  bytes: 64_000,
  nodes: 30,
  rules: 15,
  statementLength: REQUIREMENT_LIMITS.statementLength,
  outputTokens: 4_000,
  modulesPerReview: 60,
} as const

/**
 * The rules found in the code that wait for the owner (`code_rule_proposals`): a project keeps
 * at most `perProject`; a run stops storing past it.
 */
export const CODE_RULE_PROPOSAL_LIMITS = { perProject: 500 } as const

/** What one pass may send, from which its bound is derived (`RULE_PASS_CALL_BOUND`). */
export const RULE_PASS_PROMPT_BOUNDS = {
  sourceBytes: RULE_PASS_LIMITS.bytes,
  files: RULE_PASS_LIMITS.files,
  nodes: RULE_PASS_LIMITS.nodes,
} as const

/** When each priority applies to a rule read in code, as the model that proposes them is told. */
export const RULE_PRIORITY_MEANINGS = {
  must: 'the code enforces it: it refuses, rejects or always does it',
  should: 'the code only defaults to it, warns about it or lets it be bypassed',
} as const satisfies Record<RequirementPriority, string>

/**
 * What a session may spend. PENDING THE OWNER'S DECISION. A priced provider (`priceOf` of the
 * convention tests: `EVAL_PRICES`, a subscription priced as its provider's key, a model not
 * listed as its provider's most expensive) is capped in US dollars, `defaultUsd` unless the owner
 * picks another within `minUsd` (or the bound of one call, when higher) and `maxUsd`; a kind with
 * no price table (`ollama`, `openai-compatible`) is capped at `unpricedTokens` tokens instead.
 */
export const REQUIREMENT_REVIEW_CAP = {
  defaultUsd: 5,
  minUsd: 0.5,
  maxUsd: 50,
  unpricedTokens: 2_000_000,
} as const

/** The metadata of a session's sandbox on E2B: what it is for, and what the sweep lists. */
export const REQUIREMENT_REVIEW_SANDBOX_METADATA = { purpose: 'requirement-review' } as const

/** The sweep of the sandboxes of idle or ended sessions (`node ace assistant:setup`). */
export const REQUIREMENT_REVIEW_PRUNE_SCHEDULE = {
  key: 'requirement-review-sandboxes-prune',
  pattern: '*/10 * * * *',
} as const

/**
 * One verdict (or one reopening) at a time per session: the Redis slot outlives the request's
 * deadline with a margin for the writes after it. It only spares a second request the work: the
 * cap is reserved in the database (`reserveCall`).
 */
export const REQUIREMENT_REVIEW_LOCK_SECONDS =
  Math.ceil(REQUIREMENT_REVIEW_LIMITS.deadlineMs / 1000) + 60

/**
 * One opening (or reopening) at a time per account: the slot outlives the opening's steps
 * (a token, GitHub's answer, the sandbox's start, the credential, the clone, the network cut).
 */
export const REQUIREMENT_REVIEW_OPEN_LOCK_SECONDS = 120

/**
 * The space of `pg_advisory_xact_lock(space, projectId)`: the writes of a project's verdicts and
 * their staleness (`storeVerdict`, `markStaleVerdicts`) and the opening of a session run one at a
 * time per project.
 */
export const REQUIREMENT_VERDICT_LOCK_SPACE = 246_002

export { REQUIREMENT_VERDICT_LIMITS, REQUIREMENT_VERDICTS }

/**
 * What a run that names no requirement judges: those with no verdict or a stale one (`pending`),
 * or every one it can (`all`), which pays again for those already judged.
 */
export const VERDICT_RUN_SCOPES = ['pending', 'all'] as const
export type VerdictRunScope = (typeof VERDICT_RUN_SCOPES)[number]

/** The owner's resolution of a verdict, as for a finding of a review. */
export const RequirementVerdictResolution = {
  Open: 'open',
  Done: 'done',
  Dismissed: 'dismissed',
} as const
export type RequirementVerdictResolution =
  (typeof RequirementVerdictResolution)[keyof typeof RequirementVerdictResolution]
export const REQUIREMENT_VERDICT_RESOLUTIONS = Object.values(RequirementVerdictResolution)

/**
 * Why a review session, or a route that starts a run, refuses. A route answers its own as the
 * `code` of the error (`RunStartRefusal`); a job turns a session's into the run's outcome.
 */
export const RequirementReviewRefusal = {
  /** The project has no ready code map. */
  NoMap: 'no_map',
  /** The newest map names no GitHub repository. */
  NoRepository: 'no_repository',
  /** The newest map has no commit id. */
  NoCommit: 'no_commit',
  /** GitHub refuses access to the repository. */
  GithubAccess: 'github_access',
  /** GitHub did not answer. */
  GithubUnreachable: 'github_unreachable',
  /** The commit could not be fetched in the sandbox. */
  CloneFailed: 'clone_failed',
  /** E2B started no sandbox, lost it, or did not confirm it cut off. */
  Unavailable: 'sandbox_unavailable',
  /** The session's sandbox is gone (ended by E2B, killed): reopen it. */
  SandboxGone: 'sandbox_gone',
  /** Another verdict or reopening of the session, or another opening of the account, is running. */
  Busy: 'busy',
  /** The account holds `sandboxesPerAccount` sessions with a live sandbox already. */
  TooManyReviews: 'too_many_reviews',
  /** The next call could pass the session's cap. */
  CapReached: 'cap_reached',
  /** The cap asked is below what one call may cost (422). */
  CapBelowCall: 'cap_below_call',
  /** The session made `requirementsPerReview` calls. */
  ReviewFull: 'review_full',
  /** The session made `RULE_PASS_LIMITS.modulesPerReview` rule passes. */
  PassesFull: 'passes_full',
  /** The session is ended. */
  Ended: 'ended',
  /** The session is older than `maxAgeMs`: open a new one. */
  Expired: 'expired',
  /** The provider sent is not the session's: open a new session. */
  ProviderChanged: 'provider_changed',
  /** Too little of the request's deadline was left to start the call (503): try again. */
  OutOfTime: 'out_of_time',
  /** The map the session reads was deleted. */
  MapGone: 'map_gone',
  /** The requirement has no confirmed link to a node of the session's map. */
  NoLinks: 'no_links',
  /** No file of its linked nodes could be read at the commit. */
  NothingRead: 'nothing_read',
  /** The module asked for is not a business module of the session's map (404). */
  ModuleNotFound: 'module_not_found',
  /** No requirement of the project has a confirmed link a verdict can read. */
  NothingToJudge: 'nothing_to_judge',
  /** A run of the project (`ai_runs`) is queued or running: it holds the project's session. */
  RunInProgress: 'run_in_progress',
  /** The project holds `CODE_RULE_PROPOSAL_LIMITS.perProject` rule proposals: a run could keep none. */
  ProposalsFull: 'proposals_full',
} as const
export type RequirementReviewRefusal =
  (typeof RequirementReviewRefusal)[keyof typeof RequirementReviewRefusal]
