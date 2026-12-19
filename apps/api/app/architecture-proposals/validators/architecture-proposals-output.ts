import type { ModelChange, ModelChangeOp } from '@coreloom-uml/uml'
import type {
  DroppedReason,
  ProposalItemFailure,
  ProposalItemStatus,
  ProposalOrigin,
  ProposalStatus,
} from '#app/architecture-proposals/constants/proposal'
import type {
  ProposalItemBefore,
  ProposalItemProblem,
} from '#app/architecture-proposals/models/architecture-proposal-item'
import type { Paginated } from '#app/shared/pagination/paginate'

/**
 * JSON shape of one operation of a proposal. Its texts (`change`'s labels, descriptions,
 * rationale, evidence) are a stranger's: show them as plain text only.
 */
export type ProposalItemOutput = {
  id: number
  proposalId: number
  /** Its position in the batch as sent, from 0. */
  position: number
  op: ModelChangeOp
  /** The operation as sent, its free texts as the owner edited them. */
  change: ModelChange
  status: ProposalItemStatus
  failure: ProposalItemFailure | null
  /** Why it failed, when it did. */
  problems: ProposalItemProblem[] | null
  /** The ids of the operations of the same proposal it needs accepted first. */
  dependsOn: number[]
  /** The element it targets (or that its accepted creation made), when there is one. */
  elementId: number | null
  /** The relation it targets (or that its accepted creation made), when there is one. */
  relationId: number | null
  /** The view of a view operation. */
  diagramId: number | null
  /** The target element's revision, or the view's version, at the sending. */
  base: number | null
  /** The target element or relation as it was at the sending, for the before → after. */
  before: ProposalItemBefore | null
  /**
   * Refused by the owner itself (not with what it needed), and not proposed again: "Propose
   * again" applies to it. A refused update that only sends texts stops blocking new batches once
   * its target changes.
   */
  blocksResend: boolean
  decidedAt: string | null
}

/** How many operations of a proposal stand where. */
export type ProposalCountsOutput = Record<ProposalItemStatus, number>

/** JSON shape of a proposal with its operations, in the order sent. */
export type ProposalOutput = {
  id: number
  projectId: number
  origin: ProposalOrigin
  status: ProposalStatus
  /** The sender's summary: a stranger's text, plain text only. */
  summary: string
  /** The name of the API token an agent sent it with (kept after the token is revoked). */
  agentLabel: string | null
  /** Whether the token it was sent with still exists. */
  tokenActive: boolean
  codeMapId: number | null
  /**
   * For `origin: code`, the repository of the proposal's map, only when it is a canonical
   * `https://github.com/<owner>/<name>` address (`parseGithubRepository`): the web builds an
   * evidence's link from it, at the proposal's `commitSha`. It is what the map's source declared:
   * the address the owner gave for a GitHub import, or what a `map push` or an upload said of
   * itself (`repositoryUrl`, or the map's header), not checked against GitHub. So it can name any
   * public github.com repository, never another host, an address with credentials, or a path
   * beyond the repository. Null for `origin: agent` (an agent's token says nothing of its
   * repository: the web keeps the project's followed one), once the map is deleted, or when the
   * map holds no GitHub repository.
   */
  codeMapRepositoryUrl: string | null
  baseCodeMapId: number | null
  branch: string | null
  commitSha: string | null
  modelRevision: number | null
  counts: ProposalCountsOutput
  items: ProposalItemOutput[]
  createdAt: string
  settledAt: string | null
}

/** Shape returned by `GET /projects/:id/proposals`. */
export type ProposalsListOutput = Paginated<ProposalOutput>

/** Shape returned by `GET /projects/:id/proposals/count`, for the header counter. */
export type ProposalsCountOutput = {
  /** Proposals with at least one operation waiting. */
  proposals: number
  /** Operations waiting across them. */
  operations: number
  /** Coding agents' decisions waiting on the Design tab (0 while `design-records` is off). */
  decisions: number
}

/** An operation of a batch that was not stored, though the batch was, and why. */
export type DroppedChangeOutput = {
  position: number
  op: ModelChangeOp
  reason: DroppedReason
  needs?: number[]
}

/** What a review gesture answers: the operation and its proposal as they now are. */
export type ProposalReviewOutput = {
  item: ProposalItemOutput
  proposal: ProposalOutput
}

/** What `POST /proposals/:id/drafts` answers: the proposal with its drafted texts. */
export type ProposalDraftsOutput = {
  proposal: ProposalOutput
  /** Operations whose texts were written. */
  drafted: number
  /**
   * Texts left as the owner wrote them (an owner's edit by `PATCH /proposal-items/:id`): never
   * asked for nor overwritten. A drafted text counts as the source's, not the owner's: a later
   * draft may write it again.
   */
  kept: number
  /** Answers or texts of the model that were dropped (an id not asked, an empty, addressed or secret-like text). */
  dropped: number
  /** Operations left out of the prompt by its size. */
  omitted: number
}
