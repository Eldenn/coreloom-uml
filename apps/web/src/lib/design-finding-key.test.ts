import { describe, expect, it } from 'vitest'

import { designFindingKey } from '@/lib/design-finding-key'

describe('designFindingKey', () => {
  it('tells apart two findings of the model about elements that share a label', () => {
    const finding = {
      kind: 'element_in_no_view',
      subject: 'API',
      requirementId: null,
      decisionId: null,
    } as const
    const keys = [
      designFindingKey({ ...finding, keys: ['billing-api'] }),
      designFindingKey({ ...finding, keys: ['orders-api'] }),
    ]
    expect(new Set(keys).size).toBe(2)
  })

  it('tells apart two relations of one source to targets that share a label', () => {
    const finding = {
      kind: 'relation_without_label',
      subject: 'API → DB',
      requirementId: null,
      decisionId: null,
    } as const
    const keys = [
      designFindingKey({ ...finding, keys: ['api', 'billing-db'] }),
      designFindingKey({ ...finding, keys: ['api', 'orders-db'] }),
    ]
    expect(new Set(keys).size).toBe(2)
  })

  it('keys a finding of the records by its requirement or its decision', () => {
    const decision = designFindingKey({
      kind: 'decision_without_diagram',
      subject: 'Use Postgres',
      requirementId: null,
      decisionId: 4,
    })
    const requirement = designFindingKey({
      kind: 'unserved_requirement',
      subject: 'Use Postgres',
      requirementId: 4,
      decisionId: null,
    })
    expect(decision).not.toBe(requirement)
    expect(decision).toBe(
      designFindingKey({
        kind: 'decision_without_diagram',
        subject: 'Use Postgres',
        requirementId: null,
        decisionId: 4,
      }),
    )
  })

  it('never mixes a record and an element whose key reads like its id', () => {
    const element = designFindingKey({
      kind: 'element_in_no_view',
      subject: 'X',
      requirementId: null,
      decisionId: null,
      keys: ['4'],
    })
    const record = designFindingKey({
      kind: 'element_in_no_view',
      subject: 'X',
      requirementId: 4,
      decisionId: null,
    })
    expect(element).not.toBe(record)
  })
})
