import { TuyauError } from '@tuyau/core/client'
import { describe, expect, it } from 'vitest'

import { en, fr } from '@/messages'

import { webhookSendRefusal, webhookUrlRefusal } from './webhook-errors'

const answered = (status: number, body: unknown) =>
  Object.assign(new TuyauError(`Request failed with status ${String(status)}`), {
    kind: 'http' as const,
    status,
    response: body,
  })

const urlRefused = (reason: string) =>
  answered(422, { error: { message: 'Refused.', field: 'url', reason } })

describe('webhookUrlRefusal', () => {
  it('reads each reason the API gives for a refused URL', () => {
    expect(webhookUrlRefusal(urlRefused('invalid_url'))).toBe('invalid_url')
    expect(webhookUrlRefusal(urlRefused('address_refused'))).toBe('address_refused')
  })

  it('has a message in every language for each reason', () => {
    for (const reason of ['invalid_url', 'address_refused'] as const) {
      expect(en.webhooks.refused[reason]).toBeTruthy()
      expect(fr.webhooks.refused[reason]).toBeTruthy()
    }
  })

  it('ignores reasons the API no longer gives, and other fields', () => {
    expect(webhookUrlRefusal(urlRefused('denied_address'))).toBeNull()
    expect(webhookUrlRefusal(urlRefused('network'))).toBeNull()
    expect(
      webhookUrlRefusal(
        answered(422, { error: { message: 'x', field: 'events', reason: 'invalid_url' } }),
      ),
    ).toBeNull()
  })

  it('ignores any other error', () => {
    expect(
      webhookUrlRefusal(answered(409, { error: { field: 'url', reason: 'invalid_url' } })),
    ).toBeNull()
    expect(
      webhookUrlRefusal(answered(422, { errors: [{ message: 'x', field: 'url' }] })),
    ).toBeNull()
    expect(webhookUrlRefusal(new Error('invalid_url'))).toBeNull()
    expect(webhookUrlRefusal(undefined)).toBeNull()
  })
})

describe('webhookSendRefusal', () => {
  it('reads the shared throttle of Test and Resend', () => {
    expect(webhookSendRefusal(answered(429, {}))).toBe('throttled')
  })

  it('reads a full account from the only 409 that carries a reason', () => {
    const busy = answered(409, { error: { message: 'Busy.', reason: 'account_busy' } })
    expect(webhookSendRefusal(busy)).toBe('accountBusy')
  })

  it('has a message in every language for each refusal', () => {
    for (const refusal of ['throttled', 'accountBusy'] as const) {
      expect(en.webhooks[refusal]).toBeTruthy()
      expect(fr.webhooks[refusal]).toBeTruthy()
    }
  })

  it('leaves the other refusals to the API’s message', () => {
    expect(webhookSendRefusal(answered(409, { error: { message: 'In progress.' } }))).toBeNull()
    expect(webhookSendRefusal(answered(422, { error: { reason: 'account_busy' } }))).toBeNull()
    expect(webhookSendRefusal(answered(409, { error: { reason: 'other' } }))).toBeNull()
    expect(webhookSendRefusal(answered(409, undefined))).toBeNull()
    expect(webhookSendRefusal(new Error('429'))).toBeNull()
  })
})
