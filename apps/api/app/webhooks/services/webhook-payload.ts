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
 * The JSON body of a delivery. Ids, counts, enums and a link only: no name, title, summary or
 * text of the account's ever leaves in it, since the receiver is any URL the owner typed.
 */
export type WebhookBody = {
  id: string
  event: WebhookEvent
  createdAt: string
  project: { id: number }
  decision?: WebhookDecisionRef
  url: string
}

export type WebhookBodyInput = {
  deliveryUuid: string
  event: WebhookEvent
  createdAt: Date
  projectId: number
  decision?: WebhookDecisionRef
  frontendUrl: string
}

/** The project's page, on its Design tab for a decision's event. */
export function webhookLink(frontendUrl: string, projectId: number, event: WebhookEvent): string {
  const base = frontendUrl.replace(/\/+$/, '')
  const isDecision =
    event === WebhookEvent.DecisionProposed || event === WebhookEvent.DecisionReviewed
  return `${base}/projects/${projectId}${isDecision ? '?tab=design' : ''}`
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
    url: webhookLink(input.frontendUrl, input.projectId, input.event),
  }
  if (input.decision) {
    const { id, origin, status, outcome } = input.decision
    body.decision = outcome ? { id, origin, status, outcome } : { id, origin, status }
  }
  return JSON.stringify(body)
}
