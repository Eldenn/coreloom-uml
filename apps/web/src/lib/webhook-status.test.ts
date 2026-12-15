import { describe, expect, it } from 'vitest'

import {
  canAddWebhook,
  deliveryTone,
  isPendingDelivery,
  isStalledDelivery,
  isUpcomingEvent,
  orderedEvents,
  resendBlock,
  WEBHOOK_EVENTS,
  WEBHOOK_LIMITS,
  webhookState,
} from './webhook-status'

const now = Date.parse('2026-12-15T12:00:00.000Z')
/** The ISO date `minutes` before `now`. */
const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString()

describe('webhookState', () => {
  it('reads an active webhook with no failure as active', () => {
    expect(webhookState({ active: true, consecutiveFailures: 0 })).toBe('active')
  })

  it('reads an active webhook whose last deliveries failed as failing', () => {
    expect(webhookState({ active: true, consecutiveFailures: 3 })).toBe('failing')
  })

  it('tells a webhook the API disabled after its failures from one its owner switched off', () => {
    expect(
      webhookState({ active: false, consecutiveFailures: WEBHOOK_LIMITS.disableAfterFailures }),
    ).toBe('auto_disabled')
    expect(webhookState({ active: false, consecutiveFailures: 4 })).toBe('disabled')
    expect(webhookState({ active: false, consecutiveFailures: 0 })).toBe('disabled')
  })
})

describe('events', () => {
  it('offers every subscribable event but ping', () => {
    expect(WEBHOOK_EVENTS).toEqual([
      'decision.proposed',
      'decision.reviewed',
      'proposal.created',
      'proposal.settled',
    ])
  })

  it('marks the proposal events as not sent yet', () => {
    expect(isUpcomingEvent('decision.proposed')).toBe(false)
    expect(isUpcomingEvent('decision.reviewed')).toBe(false)
    expect(isUpcomingEvent('proposal.created')).toBe(true)
    expect(isUpcomingEvent('proposal.settled')).toBe(true)
  })

  it('lists subscribed events in the form’s order', () => {
    expect(orderedEvents(['proposal.settled', 'decision.reviewed', 'decision.proposed'])).toEqual([
      'decision.proposed',
      'decision.reviewed',
      'proposal.settled',
    ])
  })
})

describe('deliveries', () => {
  it('reads queued and retrying deliveries as still on their way', () => {
    expect(isPendingDelivery('queued')).toBe(true)
    expect(isPendingDelivery('retrying')).toBe(true)
    expect(isPendingDelivery('delivered')).toBe(false)
    expect(isPendingDelivery('failed')).toBe(false)
  })

  it('gives each status its tone', () => {
    expect(deliveryTone('queued')).toBe('neutral')
    expect(deliveryTone('retrying')).toBe('warning')
    expect(deliveryTone('delivered')).toBe('success')
    expect(deliveryTone('failed')).toBe('danger')
  })

  it('offers Resend for a settled delivery of an active webhook only', () => {
    expect(resendBlock({ active: true }, { status: 'failed', updatedAt: at(0) }, now)).toBeNull()
    expect(resendBlock({ active: true }, { status: 'delivered', updatedAt: at(0) }, now)).toBeNull()
    expect(resendBlock({ active: true }, { status: 'retrying', updatedAt: at(0) }, now)).toBe(
      'pending',
    )
    expect(resendBlock({ active: false }, { status: 'failed', updatedAt: at(0) }, now)).toBe(
      'endpoint_disabled',
    )
    expect(resendBlock({ active: false }, { status: 'queued', updatedAt: at(0) }, now)).toBe(
      'endpoint_disabled',
    )
  })

  it('offers Resend for a delivery on its way that has not moved for inFlightMaxMinutes', () => {
    const limit = WEBHOOK_LIMITS.inFlightMaxMinutes
    for (const status of ['queued', 'retrying'] as const) {
      expect(resendBlock({ active: true }, { status, updatedAt: at(limit - 1) }, now)).toBe(
        'pending',
      )
      expect(resendBlock({ active: true }, { status, updatedAt: at(limit) }, now)).toBeNull()
      expect(resendBlock({ active: false }, { status, updatedAt: at(limit) }, now)).toBe(
        'endpoint_disabled',
      )
    }
  })

  it('reads only a delivery still on its way as stalled', () => {
    const old = at(WEBHOOK_LIMITS.inFlightMaxMinutes + 5)
    expect(isStalledDelivery({ status: 'queued', updatedAt: old }, now)).toBe(true)
    expect(isStalledDelivery({ status: 'retrying', updatedAt: at(1) }, now)).toBe(false)
    expect(isStalledDelivery({ status: 'failed', updatedAt: old }, now)).toBe(false)
    expect(isStalledDelivery({ status: 'queued', updatedAt: 'not a date' }, now)).toBe(false)
  })
})

describe('canAddWebhook', () => {
  it('stops at the per-project limit', () => {
    expect(canAddWebhook(0)).toBe(true)
    expect(canAddWebhook(WEBHOOK_LIMITS.perProject - 1)).toBe(true)
    expect(canAddWebhook(WEBHOOK_LIMITS.perProject)).toBe(false)
  })
})
