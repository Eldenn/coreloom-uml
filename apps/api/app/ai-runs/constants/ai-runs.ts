/**
 * The queue of the owner's-model runs of the Code and Design tabs (one job class per kind):
 * listened to by the default `queue-worker`, which has what the API has for model calls
 * (`LLM_KEYS_ENCRYPTION_KEYS`, the `claude` binary, a tmpfs `CLAUDE_CODE_HOME`). Kept apart from
 * `default` so that a long run never delays a mail or a prune.
 */
export const AI_QUEUE = 'ai' as const

/** What a run does: one job class each. */
export const AiRunKind = {
  CodeRules: 'code_rules',
  RequirementVerdicts: 'requirement_verdicts',
} as const
export type AiRunKind = (typeof AiRunKind)[keyof typeof AiRunKind]
export const AI_RUN_KINDS = Object.values(AiRunKind)

export const AiRunStatus = {
  Queued: 'queued',
  Running: 'running',
  Done: 'done',
  Failed: 'failed',
  Cancelled: 'cancelled',
} as const
export type AiRunStatus = (typeof AiRunStatus)[keyof typeof AiRunStatus]

/** A run in one of these is active: at most one per project (`ai_runs_one_active_per_project`). */
export const ACTIVE_RUN_STATUSES = [AiRunStatus.Queued, AiRunStatus.Running] as const

/** Why a run ended as it did: a reason code, never a message or a value of the run. */
export const AiRunOutcome = {
  Interrupted: 'interrupted',
  TimeLimit: 'time_limit',
  ProposalsFull: 'proposals_full',
  CapReached: 'cap_reached',
  ProviderFailed: 'provider_failed',
  ProviderProblem: 'provider_problem',
  GithubAccess: 'github_access',
  GithubUnreachable: 'github_unreachable',
  CloneFailed: 'clone_failed',
  SandboxUnavailable: 'sandbox_unavailable',
  NoMap: 'no_map',
  NoRepository: 'no_repository',
  NoCommit: 'no_commit',
  TooManyReviews: 'too_many_reviews',
  Busy: 'busy',
  Error: 'error',
} as const
export type AiRunOutcome = (typeof AiRunOutcome)[keyof typeof AiRunOutcome]

export const AI_RUN_LIMITS = {
  /** Past it, counted from its start, a run stops by itself (`time_limit`). */
  hardLimitMs: 7_200_000,
  /**
   * The sweep ends (`interrupted`) a run still active this long past `hardLimitMs`, counted from
   * its start (from its creation while it never started).
   */
  sweepMarginMs: 300_000,
  /**
   * The sweep ends a run whose job gives no sign of life this long: a `running` one whose row
   * was last written then (`interrupted`; the job writes it at its start and after each item, and
   * one item takes a few minutes at most), and one whose cancel was asked then (`cancelled`).
   */
  staleMs: 900_000,
  /** What queuing a run's job may take; past it the run ends `failed` (`error`), 503. */
  queueTimeoutMs: 2_000,
  /** Runs `GET /projects/:id/ai-runs` answers, newest first. */
  listed: 10,
} as const

/** `ai_runs_one_active_per_project`: the partial unique index a second active run hits. */
export const ONE_ACTIVE_RUN_INDEX = 'ai_runs_one_active_per_project' as const

export const AI_RUN_NOT_FOUND = { error: { message: 'Run not found' } } as const

/** 503: the run's job could not be queued in time; the run was ended and nothing runs. */
export const RUN_NOT_QUEUED = {
  error: { message: 'The run could not be queued: try again', code: 'unavailable' },
} as const
