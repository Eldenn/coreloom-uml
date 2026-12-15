import { TuyauError } from '@tuyau/core/client'
import { describe, expect, it } from 'vitest'

import {
  type DecisionItem,
  decisionPlan,
  type ListedProposal,
  pendingDependants,
  refusalDecides,
  shownProposals,
} from '@/lib/proposal-decisions'

const op = (id: number, dependsOn: number[] = [], status: DecisionItem['status'] = 'pending') => ({
  id,
  status,
  dependsOn,
})

describe('decisionPlan', () => {
  // 1 creates an element, 2 adds it to a view (needs 1), 3 needs 2, 4 is independent.
  const items = [op(1), op(2, [1]), op(3, [2]), op(4)]

  it('waits on the accepted operation only', () => {
    expect(decisionPlan({ kind: 'accept', itemId: 1 }, items)).toEqual({ keep: [1], waitFor: [1] })
  })

  it('waits on the refused operation only, never on an independent one that stays pending', () => {
    const plan = decisionPlan({ kind: 'refuse', itemId: 1 }, items)
    expect(plan.waitFor).toEqual([1])
    // Its dependants, refused with it, stay shown on an element's sheet; 4 is not one of them.
    expect(plan.keep).toEqual([1, 2, 3])
  })

  it('waits on every pending operation for "Refuse the rest"', () => {
    const decided = [op(1, [], 'accepted'), op(2, [1]), op(3, [2]), op(4)]
    expect(decisionPlan({ kind: 'rest' }, decided)).toEqual({ keep: [2, 3, 4], waitFor: [2, 3, 4] })
  })

  it('finds the dependants through others, and only the pending ones', () => {
    expect(pendingDependants(1, items)).toEqual([2, 3])
    expect(pendingDependants(1, [op(1), op(2, [1], 'stale'), op(3, [2])])).toEqual([])
    expect(pendingDependants(4, items)).toEqual([])
  })
})

describe('refusalDecides', () => {
  const refusal = (status: number, code?: string) =>
    Object.assign(new TuyauError(`Request failed with status ${String(status)}`), {
      kind: 'http' as const,
      status,
      response: { error: { message: 'x', ...(code ? { code } : {}) } },
    })

  it('waits for the proposal read again when the refusal stored a status', () => {
    expect(refusalDecides(refusal(409, 'stale'))).toBe(true)
    expect(refusalDecides(refusal(422, 'failed'))).toBe(true)
    expect(refusalDecides(refusal(409, 'not_pending'))).toBe(true)
  })

  it('says at once a refusal that changed nothing shown', () => {
    expect(refusalDecides(refusal(409, 'depends_on'))).toBe(false)
    expect(refusalDecides(refusal(404))).toBe(false)
    expect(refusalDecides(refusal(500))).toBe(false)
    expect(refusalDecides(new Error('Failed to fetch'))).toBe(false)
    expect(refusalDecides(null)).toBe(false)
  })
})

describe('shownProposals', () => {
  const proposal = (
    id: number,
    status: ListedProposal['status'],
    createdAt = `2026-12-1${String(id)}`,
  ) => ({ id, status, createdAt })

  it('lists the waiting proposals newest first', () => {
    const pending = [proposal(1, 'pending'), proposal(3, 'pending'), proposal(2, 'pending')]
    expect(shownProposals(pending, [], []).map((p) => p.id)).toEqual([3, 2, 1])
  })

  it('keeps a proposal decided during the visit, from the list or read one by one', () => {
    // Still in the pending list as the decision's answer wrote it.
    const inList = [proposal(1, 'pending'), proposal(2, 'settled')]
    expect(shownProposals(inList, [2], [undefined]).map((p) => p.id)).toEqual([2, 1])
    // Gone from the list once it was read again: from its own read.
    const settled = proposal(2, 'settled')
    expect(shownProposals([proposal(1, 'pending')], [2], [settled])).toEqual([
      settled,
      proposal(1, 'pending'),
    ])
  })

  it('leaves out a proposal that ended once it is let go: it belongs to the history', () => {
    const inList = [proposal(1, 'pending'), proposal(2, 'settled')]
    expect(shownProposals(inList, [], []).map((p) => p.id)).toEqual([1])
    expect(shownProposals([], [], [proposal(2, 'settled')])).toEqual([])
  })
})
