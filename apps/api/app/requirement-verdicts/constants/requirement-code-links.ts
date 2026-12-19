import { LINK_PROPOSAL_LIMITS } from '@coreloom-uml/llm'

/**
 * Where a requirement link stands: proposed by the owner's model, confirmed or dismissed by the
 * owner. A model's later proposal never changes a confirmed or a dismissed one.
 */
export const RequirementLinkState = {
  Proposed: 'proposed',
  Confirmed: 'confirmed',
  Dismissed: 'dismissed',
} as const
export type RequirementLinkState = (typeof RequirementLinkState)[keyof typeof RequirementLinkState]
export const REQUIREMENT_LINK_STATES = Object.values(RequirementLinkState)

/** What the owner may set a link to. */
export const REQUIREMENT_LINK_DECISIONS = [
  RequirementLinkState.Confirmed,
  RequirementLinkState.Dismissed,
] as const

/** Who made a link: the owner's model (a proposal) or the owner (by hand). */
export const RequirementLinkOrigin = {
  Model: 'model',
  Owner: 'owner',
} as const
export type RequirementLinkOrigin =
  (typeof RequirementLinkOrigin)[keyof typeof RequirementLinkOrigin]

export const REQUIREMENT_LINK_LIMITS = {
  /** Links of one requirement that are not dismissed: past it, nothing more is linked (409). */
  perRequirement: 20,
  /** Links of one requirement, dismissed ones included: past it, a proposal stores nothing new. */
  storedPerRequirement: 100,
} as const

/** Bounds of one proposal: the candidates sent to the owner's model and the links it may name. */
export { LINK_PROPOSAL_LIMITS }

/** Why a link route refuses before anything is written. */
export const RequirementLinkRefusal = {
  /** The project has no ready code map. */
  NoMap: 'no_map',
  /** The newest ready map's code graph could not be built. */
  NoGraph: 'no_graph',
  /** The key names no node of the newest ready map. */
  NotANode: 'not_a_node',
  /** The requirement holds `REQUIREMENT_LINK_LIMITS.perRequirement` links already. */
  Full: 'full',
} as const
export type RequirementLinkRefusal =
  (typeof RequirementLinkRefusal)[keyof typeof RequirementLinkRefusal]
