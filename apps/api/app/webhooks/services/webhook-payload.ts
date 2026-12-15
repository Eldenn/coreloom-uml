import type {
  ProposalItemStatus,
  ProposalOrigin,
  ProposalStatus,
} from '#app/architecture-proposals/constants/proposal'
import type { DecisionOrigin, DecisionStatus } from '#app/decisions/constants/decision'
import { WebhookEvent, type WebhookReviewOutcome } from '#app/webhooks/constants/webhooks'

/** The decision an event is about: ids and enums only, never its title or its text. */
export type WebhookDecisionRef = {
  id: number
  origin: DecisionOrigin
  status: DecisionStatus
  outcome?: WebhookReviewOutcome
}

/**
 * The proposal of changes to the architecture model an event is about: its id, enums and how many
 * of its operations stand where, never its summary, its operations or the agent's name.
 */
export type WebhookProposalRef = {
  id: number
  origin: ProposalOrigin
  status: ProposalStatus
  counts: Record<ProposalItemStatus, number>
}

/**
 * The JSON body of a delivery. Ids, counts, enums and a link only: no name, title, summary or
 * text of the account's ever leaves in it, since the receiver is any URL the owner typed.
 */
export type WebhookBody = {
  id: string
  event: WebhookEvent
  createdAt: string
  project: { id: number }
  decision?: WebhookDecisionRef
  proposal?: WebhookProposalRef
  url: string
}

export type WebhookBodyInput = {
  deliveryUuid: string
  event: WebhookEvent
  createdAt: Date
  projectId: number
  decision?: WebhookDecisionRef
  proposal?: WebhookProposalRef
  frontendUrl: string
}

/**
 * The project's page: on its Design tab for a decision's event, on its Model tab with the proposal
 * open for a proposal's event.
 */
export function webhookLink(
  frontendUrl: string,
  projectId: number,
  event: WebhookEvent,
  proposalId?: number,
): string {
  const base = `${frontendUrl.replace(/\/+$/, '')}/projects/${projectId}`
  if (event === WebhookEvent.DecisionProposed || event === WebhookEvent.DecisionReviewed) {
    return `${base}?tab=design`
  }
  if (
    proposalId !== undefined &&
    (event === WebhookEvent.ProposalCreated || event === WebhookEvent.ProposalSettled)
  ) {
    return `${base}?tab=model&proposal=${proposalId}`
  }
  return base
}

/**
 * The body as it is stored and sent, byte for byte the same at every attempt and resend (the
 * signature covers these bytes). Builds every key by hand: nothing given beyond them gets in.
 */
export function buildWebhookBody(input: WebhookBodyInput): string {
  const body: WebhookBody = {
    id: input.deliveryUuid,
    event: input.event,
    createdAt: input.createdAt.toISOString(),
    project: { id: input.projectId },
    url: webhookLink(input.frontendUrl, input.projectId, input.event, input.proposal?.id),
  }
  if (input.decision) {
    const { id, origin, status, outcome } = input.decision
    body.decision = outcome ? { id, origin, status, outcome } : { id, origin, status }
  }
  if (input.proposal) {
    const { id, origin, status, counts } = input.proposal
    body.proposal = {
      id,
      origin,
      status,
      counts: {
        pending: counts.pending,
        accepted: counts.accepted,
        rejected: counts.rejected,
        stale: counts.stale,
        failed: counts.failed,
      },
    }
  }
  return JSON.stringify(body)
}
