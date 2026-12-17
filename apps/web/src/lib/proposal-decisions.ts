// What a decision on a proposal's card keeps on screen and waits for: pure, so it runs in Node unit
// tests. `ReviewCard` (model/proposal-card.tsx) reads it for each Accept, Refuse and "Refuse the
// rest", and the decision hooks (`architecture-proposals.ts`) for what a refusal changed.
import { TuyauError } from '@tuyau/core/client'

/**
 * Whether a refused decision left the operation decided in what is stored: an accept that found
 * its target changed (`stale`) or could not apply (`failed`) stores that status, and `not_pending`
 * means it was decided elsewhere. The proposal is then read again before the card settles; any
 * other refusal (`depends_on`, a network error, a 500, a 404) changes nothing the card shows, and
 * is said at once.
 */
export function refusalDecides(error: unknown): boolean {
  if (!(error instanceof TuyauError)) return false
  const body = error.response as { error?: { code?: unknown } } | undefined
  const code = body?.error?.code
  return code === 'stale' || code === 'failed' || code === 'not_pending'
}

/** What this reads of an operation. */
export interface DecisionItem {
  id: number
  status: 'pending' | 'accepted' | 'rejected' | 'stale' | 'failed'
  dependsOn: readonly number[]
}

export type Decision = { kind: 'accept' | 'refuse'; itemId: number } | { kind: 'rest' }

export interface DecisionPlan {
  /**
   * The operations to keep shown once decided (an element's sheet hides decided ones otherwise):
   * the one decided and, for a refusal, the pending operations it refuses with it.
   */
  keep: number[]
  /**
   * The operations whose decision the card must render before the handler resolves. Only those the
   * API surely decides: a refusal's dependants are kept but not waited on, an independent pending
   * operation would never change.
   */
  waitFor: number[]
}

/** The pending operations that need `itemId`, directly or through another one. */
export function pendingDependants(itemId: number, items: readonly DecisionItem[]): number[] {
  const refused = new Set([itemId])
  let grew = true
  while (grew) {
    grew = false
    for (const item of items) {
      if (item.status !== 'pending' || refused.has(item.id)) continue
      if (item.dependsOn.some((id) => refused.has(id))) {
        refused.add(item.id)
        grew = true
      }
    }
  }
  refused.delete(itemId)
  return items.filter((item) => refused.has(item.id)).map((item) => item.id)
}

export function decisionPlan(decision: Decision, items: readonly DecisionItem[]): DecisionPlan {
  switch (decision.kind) {
    case 'accept':
      return { keep: [decision.itemId], waitFor: [decision.itemId] }
    case 'refuse':
      return {
        keep: [decision.itemId, ...pendingDependants(decision.itemId, items)],
        waitFor: [decision.itemId],
      }
    case 'rest': {
      const pending = items.filter((item) => item.status === 'pending').map((item) => item.id)
      return { keep: pending, waitFor: pending }
    }
  }
}

/** What this reads of a proposal to list it. */
export interface ListedProposal {
  id: number
  status: 'pending' | 'settled' | 'superseded'
  createdAt: string
}

/**
 * The proposals a review list shows, newest first: those still waiting, and those `kept` (decided
 * during this visit, and not let go yet) as last read, whether from the pending list (which holds
 * a decided one until it is read again) or one by one. A proposal no longer waiting and not kept
 * is left out: it belongs to the history.
 */
export function shownProposals<P extends ListedProposal>(
  pending: readonly P[],
  kept: readonly number[],
  keptRead: readonly (P | undefined)[],
): P[] {
  const keep = new Set(kept)
  const byId = new Map<number, P>()
  for (const proposal of pending)
    if (proposal.status === 'pending' || keep.has(proposal.id)) byId.set(proposal.id, proposal)
  for (const proposal of keptRead)
    if (proposal && keep.has(proposal.id) && !byId.has(proposal.id)) byId.set(proposal.id, proposal)
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)
}
