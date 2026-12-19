import type {
  RequirementLinkOrigin,
  RequirementLinkState,
} from '#app/requirement-verdicts/constants/requirement-code-links'

/** The node a link names, read from the project's newest ready map; null when it is not there. */
export type LinkedNodeOutput = {
  kind: string
  name: string
  path: string | null
  line: number | null
}

export type RequirementCodeLinkOutput = {
  id: number
  requirementId: number
  codeKey: string
  state: RequirementLinkState
  /** The node is in no map newer than the one it was linked on. */
  orphaned: boolean
  origin: RequirementLinkOrigin
  /** The commit of the map a proposal was made on. */
  proposedCommit: string | null
  provider: { kind: string; model: string } | null
  node: LinkedNodeOutput | null
  createdAt: string
  updatedAt: string
}

/** `GET /projects/:id/requirement-code-links` */
export type RequirementCodeLinksOutput = {
  /** The newest ready map the nodes were read from, or null when the project has none. */
  codeMapId: number | null
  links: RequirementCodeLinkOutput[]
}

/** `POST /requirements/:id/code-links/proposals` */
export type RequirementLinkProposalOutput = {
  codeMapId: number
  /** Every link of the requirement after the proposal. */
  links: RequirementCodeLinkOutput[]
  /** Links the proposal stored or refreshed (never a confirmed or dismissed one). */
  proposed: number
  /** Answers dropped: a candidate not sent, twice the same, or past the bound. */
  dropped: number
  /** Candidates left out of the prompt by its bounds. */
  omitted: number
  /** Candidates sent. */
  candidates: number
}

/** `POST /requirements/:id/code-links`, `PATCH /requirement-code-links/:id` */
export type RequirementCodeLinkSavedOutput = {
  link: RequirementCodeLinkOutput
}
