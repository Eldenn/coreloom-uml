import { createHmac } from 'node:crypto'
import { test } from '@japa/runner'
import { WebhookEvent, WebhookReviewOutcome } from '#app/webhooks/constants/webhooks'
import { buildWebhookBody, webhookLink } from '#app/webhooks/services/webhook-payload'
import { webhookSignature } from '#app/webhooks/services/webhook-signature'

const UUID = '6f1c7a52-8f0e-4c55-9d7b-3d1b2a4c9e10'
const CREATED = new Date('2026-12-13T10:00:00.000Z')

test.group('Webhooks - signature', () => {
  test('is the hex HMAC-SHA256 of the timestamp, a dot and the body', ({ assert }) => {
    const body = '{"id":"x"}'
    const expected = createHmac('sha256', 'whsec_test').update(`1765620000.${body}`).digest('hex')
    assert.equal(webhookSignature('whsec_test', 1765620000, body), `sha256=${expected}`)
  })

  test('changes with the secret, the timestamp and the body', ({ assert }) => {
    const base = webhookSignature('whsec_a', 1, 'b')
    assert.notEqual(webhookSignature('whsec_b', 1, 'b'), base)
    assert.notEqual(webhookSignature('whsec_a', 2, 'b'), base)
    assert.notEqual(webhookSignature('whsec_a', 1, 'c'), base)
    assert.match(base, /^sha256=[0-9a-f]{64}$/)
  })
})

test.group('Webhooks - payload', () => {
  test('a ping carries the delivery, the event, the project id and its link only', ({ assert }) => {
    const body = JSON.parse(
      buildWebhookBody({
        deliveryUuid: UUID,
        event: WebhookEvent.Ping,
        createdAt: CREATED,
        projectId: 7,
        frontendUrl: 'https://app.example.com/',
      }),
    )
    assert.deepEqual(body, {
      id: UUID,
      event: 'ping',
      createdAt: '2026-12-13T10:00:00.000Z',
      project: { id: 7 },
      url: 'https://app.example.com/projects/7',
    })
  })

  test("a decision's event carries ids and enums only, whatever else it is given", ({ assert }) => {
    const decision = {
      id: 12,
      origin: 'agent',
      status: 'proposed',
      outcome: WebhookReviewOutcome.Dismissed,
      title: 'Quorvexa secret plan',
      context: 'Private text',
    } as const
    const raw = buildWebhookBody({
      deliveryUuid: UUID,
      event: WebhookEvent.DecisionReviewed,
      createdAt: CREATED,
      projectId: 7,
      decision,
      frontendUrl: 'https://app.example.com',
    })
    const body = JSON.parse(raw)
    assert.sameMembers(Object.keys(body), [
      'id',
      'event',
      'createdAt',
      'project',
      'decision',
      'url',
    ])
    assert.deepEqual(body.project, { id: 7 })
    assert.deepEqual(body.decision, {
      id: 12,
      origin: 'agent',
      status: 'proposed',
      outcome: 'dismissed',
    })
    assert.equal(body.url, 'https://app.example.com/projects/7?tab=design')
    assert.notInclude(raw, 'Quorvexa')
    assert.notInclude(raw, 'Private')
  })

  test('a proposed decision has no outcome', ({ assert }) => {
    const body = JSON.parse(
      buildWebhookBody({
        deliveryUuid: UUID,
        event: WebhookEvent.DecisionProposed,
        createdAt: CREATED,
        projectId: 3,
        decision: { id: 4, origin: 'agent', status: 'proposed' },
        frontendUrl: 'https://app.example.com',
      }),
    )
    assert.deepEqual(body.decision, { id: 4, origin: 'agent', status: 'proposed' })
  })

  test('links to the Design tab for decisions only', ({ assert }) => {
    assert.equal(
      webhookLink('https://a.example', 1, WebhookEvent.DecisionProposed),
      'https://a.example/projects/1?tab=design',
    )
    assert.equal(
      webhookLink('https://a.example', 1, WebhookEvent.ProposalCreated),
      'https://a.example/projects/1',
    )
  })

  test("links to the proposal on the Model tab for a proposal's events", ({ assert }) => {
    assert.equal(
      webhookLink('https://a.example/', 1, WebhookEvent.ProposalCreated, 9),
      'https://a.example/projects/1?tab=model&proposal=9',
    )
    assert.equal(
      webhookLink('https://a.example', 1, WebhookEvent.ProposalSettled, 9),
      'https://a.example/projects/1?tab=model&proposal=9',
    )
    assert.equal(
      webhookLink('https://a.example', 1, WebhookEvent.DecisionReviewed, 9),
      'https://a.example/projects/1?tab=design',
    )
  })

  test("a proposal's event carries its id, enums and counts only", ({ assert }) => {
    const proposal = {
      id: 9,
      origin: 'agent',
      status: 'settled',
      counts: { pending: 0, accepted: 2, rejected: 1, stale: 0, failed: 0, extra: 5 },
      summary: 'Quorvexa payments',
      agentLabel: 'Private agent',
    } as const
    const raw = buildWebhookBody({
      deliveryUuid: UUID,
      event: WebhookEvent.ProposalSettled,
      createdAt: CREATED,
      projectId: 7,
      proposal,
      frontendUrl: 'https://app.example.com',
    })
    const body = JSON.parse(raw)
    assert.sameMembers(Object.keys(body), [
      'id',
      'event',
      'createdAt',
      'project',
      'proposal',
      'url',
    ])
    assert.deepEqual(body.proposal, {
      id: 9,
      origin: 'agent',
      status: 'settled',
      counts: { pending: 0, accepted: 2, rejected: 1, stale: 0, failed: 0 },
    })
    assert.equal(body.url, 'https://app.example.com/projects/7?tab=model&proposal=9')
    assert.notInclude(raw, 'Quorvexa')
    assert.notInclude(raw, 'Private')
  })
})
