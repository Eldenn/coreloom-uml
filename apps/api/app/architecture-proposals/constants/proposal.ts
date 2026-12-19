import {
  MODEL_CHANGE_LIMITS,
  MODEL_CHANGE_ORIGINS,
  type ModelChangeOrigin,
} from '@coreloom-uml/uml'

/** Who sent a proposal: a coding agent (MCP) or the drift computed at a ready code map. */
export const ProposalOrigin = {
  Agent: 'agent',
  Code: 'code',
} as const satisfies Record<string, ModelChangeOrigin>
export type ProposalOrigin = ModelChangeOrigin
export const PROPOSAL_ORIGINS = MODEL_CHANGE_ORIGINS

/**
 * Where a proposal stands: `pending` while one of its operations waits for the owner, `settled`
 * once none does, `superseded` when a newer code proposal of the same project and branch replaced
 * it (its pending operations turned `stale`).
 */
export const ProposalStatus = {
  Pending: 'pending',
  Settled: 'settled',
  Superseded: 'superseded',
} as const
export type ProposalStatus = (typeof ProposalStatus)[keyof typeof ProposalStatus]
export const PROPOSAL_STATUSES = Object.values(ProposalStatus)

/** The statuses of a proposal that waits for nothing any more. */
export const ENDED_PROPOSAL_STATUSES = [ProposalStatus.Settled, ProposalStatus.Superseded] as const

/**
 * Where one operation stands: `pending` until the owner decides; `accepted` once written,
 * `rejected` when refused (by the owner, with what depended on it, or by "Refuse the rest"),
 * `stale` when its target changed since the sending (nothing written), `failed` when it could not
 * be applied (`ProposalItemFailure`, nothing written).
 */
export const ProposalItemStatus = {
  Pending: 'pending',
  Accepted: 'accepted',
  Rejected: 'rejected',
  Stale: 'stale',
  Failed: 'failed',
} as const
export type ProposalItemStatus = (typeof ProposalItemStatus)[keyof typeof ProposalItemStatus]
export const PROPOSAL_ITEM_STATUSES = Object.values(ProposalItemStatus)

/** Why an accepted operation could not be applied. */
export const ProposalItemFailure = {
  /** Its target (an element, a relation, a view) is gone. */
  NotFound: 'not_found',
  /** It would break the model or the view, or cannot be applied at all (a bad code pattern). */
  Invalid: 'invalid',
  /**
   * The architecture is no longer linked, a step of a sequence names the participant, or another
   * element holds the code pattern.
   */
  Conflict: 'conflict',
} as const
export type ProposalItemFailure = (typeof ProposalItemFailure)[keyof typeof ProposalItemFailure]

/** Why an operation of a batch was not stored, though the batch was. */
export const DroppedReason = {
  /** It changes nothing in the model or the view (`isNoOpChange`). */
  NoOp: 'no_op',
  /** The same operation (same fingerprint) already waits in the project. */
  AlreadyPending: 'already_pending',
  /** The owner refused the same operation and has not proposed it again. */
  Refused: 'refused',
  /** It needs an operation of the batch that was dropped. */
  DependsOnDropped: 'depends_on_dropped',
} as const
export type DroppedReason = (typeof DroppedReason)[keyof typeof DroppedReason]

/** The `code` of a refused review gesture, for the web to say in the owner's language. */
export const ProposalErrorCode = {
  NotPending: 'not_pending',
  DependsOn: 'depends_on',
  Stale: 'stale',
  Failed: 'failed',
  NotRejected: 'not_rejected',
  NothingToEdit: 'nothing_to_edit',
  InvalidEdit: 'invalid_edit',
  /** "Draft the texts" on a proposal that is not a code proposal (O6: an agent writes its own). */
  NotCode: 'not_code',
  /** "Draft the texts" where no pending operation has a free text to write. */
  NothingToDraft: 'nothing_to_draft',
  /** "Draft the texts" on a code proposal whose map was deleted since. */
  CodeMapGone: 'code_map_gone',
} as const
export type ProposalErrorCode = (typeof ProposalErrorCode)[keyof typeof ProposalErrorCode]

/**
 * Bounds of the proposals of a project: at most `agentPending` proposals of coding agents waiting
 * (apart from `AGENT_PROPOSALS_WAITING_MAX`, the agents' decisions), `changesPerProposal`
 * operations in one (`MODEL_CHANGE_LIMITS.changesPerBatch`), `settledKept` ended proposals kept
 * (the oldest deleted when one more ends), one code proposal pending per branch (a new one
 * supersedes it). `agentLabel` is the width of an API token's name.
 */
export const PROPOSAL_LIMITS = {
  agentPending: 10,
  changesPerProposal: MODEL_CHANGE_LIMITS.changesPerBatch,
  settledKept: 200,
  agentLabel: 100,
  branch: 200,
  commitSha: 64,
} as const

/** Width of the columns of open lists (an operation, a status). */
export const PROPOSAL_COLUMN_LENGTHS = {
  origin: 16,
  status: 16,
  op: 32,
  failure: 16,
  /** A sha256 in hex. */
  fingerprintHash: 64,
} as const

/**
 * The codes of the problems an accepted `link_code` fails with (`addElementCodeLink`): another
 * element holds the pattern or the element holds as many as it may (`conflict`), the pattern is
 * not one, or its match is `prefix`, which this version does not write (`invalid`).
 */
export const LinkCodeProblemCode = {
  PatternHeld: 'code_pattern_held',
  LinksFull: 'code_links_full',
  InvalidPattern: 'code_pattern_invalid',
  UnsupportedMatch: 'code_match_unsupported',
} as const
export type LinkCodeProblemCode = (typeof LinkCodeProblemCode)[keyof typeof LinkCodeProblemCode]

export const PROPOSAL_NOT_FOUND = { error: { message: 'Proposal not found' } } as const
export const PROPOSAL_ITEM_NOT_FOUND = {
  error: { message: 'Proposal operation not found' },
} as const
export const PROPOSALS_NOT_FOUND = { error: { message: 'Not found' } } as const
