import { MODEL_PROBLEM_CODES, type ModelChange } from '@coreloom-uml/uml'
import { TuyauError } from '@tuyau/core/client'
import { describe, expect, it, vi } from 'vitest'

import type { ItemRead, OperationContext, Proposal } from '@/lib/architecture-proposals'
import type { ProviderCallFailure } from '@/lib/llm-provider'
import { en, fr } from '@/messages'

// The client reads the deployment's settings on `window` when it loads; Node has no `window`.
vi.hoisted(() => {
  vi.stubGlobal('window', {})
})

const {
  authorLine,
  blockingItems,
  cardOperation,
  concernsElement,
  deadDependencies,
  decisionShown,
  draftable,
  editBody,
  editableTexts,
  itemFields,
  modelBefore,
  PROPOSAL_PROBLEM_CODES,
  problemText,
  resendShown,
  withProposal,
} = await import('@/lib/architecture-proposals')
const { DRAFT_ERROR_CODES, draftErrorMessage, proposalErrorMessage } =
  await import('@/lib/architecture-proposal-errors')

const t = en.proposals
const tm = en.model
/** Names an element by its key, as a model that holds none of them would. */
const byKey = (key: string) => key
/** Names the elements by their label, as the card does. */
const labels = (key: string) => ({ shop: 'Shop', payments: 'Payments' })[key] ?? key

function item(id: number, change: ModelChange, rest: Partial<ItemRead> = {}): ItemRead {
  return {
    id,
    position: id - 1,
    op: change.op,
    change,
    status: 'pending',
    failure: null,
    problems: null,
    dependsOn: [],
    elementId: null,
    before: null,
    blocksResend: false,
    ...rest,
  }
}

const createPayments: ModelChange = {
  op: 'create_element',
  key: 'payments',
  kind: 'container',
  label: 'Payments',
  parentKey: 'shop',
}
const addToView: ModelChange = { op: 'add_to_view', viewId: 7, key: 'payments' }

const context = (items: ItemRead[], extra: Partial<OperationContext> = {}): OperationContext => ({
  items,
  proposalStatus: 'pending',
  name: labels,
  viewTitle: (id) => (id === 7 ? 'Containers' : t.unknownView(id)),
  follow: null,
  source: { origin: 'agent', codeMapRepositoryUrl: null, commitSha: null },
  t,
  tm,
  ...extra,
})

describe('blockingItems', () => {
  it('is blocked only by a dependency that still waits', () => {
    const create = item(1, createPayments)
    const add = item(2, addToView, { dependsOn: [1] })
    expect(blockingItems(add, [create, add])).toEqual([create])
    const accepted = { ...create, status: 'accepted' as const }
    expect(blockingItems(add, [accepted, add])).toEqual([])
  })

  it('says a dependency that ended otherwise means it can no longer be accepted', () => {
    for (const status of ['stale', 'failed', 'rejected'] as const) {
      const create = item(1, createPayments, { status })
      const add = item(2, addToView, { dependsOn: [1] })
      expect(blockingItems(add, [create, add])).toEqual([])
      expect(deadDependencies(add, [create, add])).toEqual([create])
      const operation = cardOperation(add, context([create, add]))
      expect(operation.blockedBy).toBeUndefined()
      expect(operation.status).toBe('pending')
      expect(operation.reason).toBe(t.cannotAccept(t.deadDependency('#1', t.itemStatuses[status])))
    }
    const stale = item(1, createPayments, { status: 'stale' })
    const add = item(2, addToView, { dependsOn: [1] })
    expect(cardOperation(add, context([stale, add], { t: fr.proposals })).reason).toBe(
      'Ne peut plus être acceptée : n° 1 est périmée. Refusez-la ; une source pourra la proposer à nouveau.',
    )
  })

  it('blocks nothing once the operation is decided', () => {
    const create = item(1, createPayments)
    const add = item(2, addToView, { dependsOn: [1], status: 'rejected' })
    expect(blockingItems(add, [create, add])).toEqual([])
  })

  it('names the blocking operations on the card, by their place in the proposal', () => {
    const create = item(1, createPayments)
    const add = item(2, addToView, { dependsOn: [1] })
    expect(cardOperation(add, context([create, add])).blockedBy).toEqual([
      '#1 Create element Payments',
    ])
  })
})

describe('authorLine', () => {
  it('names a coding agent by its token', () => {
    const proposal = {
      origin: 'agent' as const,
      agentLabel: 'ci-bot',
      commitSha: null,
      branch: null,
    }
    expect(authorLine(proposal, t)).toBe('ci-bot via MCP')
    expect(authorLine({ ...proposal, agentLabel: null }, t)).toBe('A coding agent via MCP')
    expect(authorLine(proposal, fr.proposals)).toBe('ci-bot via MCP')
  })

  it('names a code map by its short commit and branch', () => {
    const proposal = {
      origin: 'code' as const,
      agentLabel: null,
      commitSha: '0123456789abcdef0123456789abcdef01234567',
      branch: 'main',
    }
    expect(authorLine(proposal, t)).toBe('Code map · commit 0123456 on main')
    expect(authorLine({ ...proposal, branch: null }, t)).toBe('Code map · commit 0123456')
    expect(authorLine({ ...proposal, commitSha: null }, t)).toBe('Code map · main')
    expect(authorLine({ ...proposal, commitSha: 'not-a-sha', branch: null }, t)).toBe('Code map')
  })
})

describe('evidence on the card', () => {
  const follow = { repositoryUrl: 'https://github.com/acme/shop' }
  const sha = 'abcdef1234567'
  const agent = { origin: 'agent' as const, codeMapRepositoryUrl: null, commitSha: sha }
  const code = (codeMapRepositoryUrl: string | null) => ({
    origin: 'code' as const,
    codeMapRepositoryUrl,
    commitSha: sha,
  })

  it('hands the card a link only where one is built', () => {
    const change: ModelChange = {
      ...createPayments,
      evidence: [{ path: 'src/pay.ts', line: 3 }],
    }
    const withFollow = cardOperation(item(1, change), context([], { follow, source: agent }))
    expect(withFollow.evidence).toEqual([
      {
        path: 'src/pay.ts',
        line: 3,
        href: 'https://github.com/acme/shop/blob/abcdef1234567/src/pay.ts#L3',
      },
    ])
    const without = cardOperation(item(1, change), context([]))
    expect(without.evidence).toEqual([{ path: 'src/pay.ts', line: 3 }])
    const fromMap = cardOperation(
      item(1, change),
      context([], { follow, source: code('https://github.com/acme/billing') }),
    )
    expect(fromMap.evidence).toEqual([
      {
        path: 'src/pay.ts',
        line: 3,
        href: 'https://github.com/acme/billing/blob/abcdef1234567/src/pay.ts#L3',
      },
    ])
    const mapGone = cardOperation(item(1, change), context([], { follow, source: code(null) }))
    expect(mapGone.evidence).toEqual([{ path: 'src/pay.ts', line: 3 }])
  })
})

describe('cardOperation keeps a source’s text as plain text', () => {
  const hostile = '<script>alert(1)</script> **bold** [link](javascript:alert(1)) <img src=x>'

  it('hands the rationale, the target and the evidence over as sent, as strings', () => {
    const change: ModelChange = {
      op: 'create_element',
      key: 'evil',
      kind: 'system',
      label: hostile,
      rationale: hostile,
      evidence: [{ path: 'src/<b>x</b>.ts' }],
    }
    const operation = cardOperation(item(1, change), context([]))
    expect(operation.target).toBe(hostile)
    expect(operation.rationale).toBe(hostile)
    expect(operation.evidence).toEqual([{ path: 'src/<b>x</b>.ts' }])
    for (const value of [operation.type, operation.target, operation.rationale])
      expect(typeof value).toBe('string')
    expect(operation.diff).toBeUndefined()
    expect(operation.preview).toBeUndefined()
  })

  it('shows a hostile label in the diff as the text it is', () => {
    const change: ModelChange = {
      op: 'create_element',
      key: 'evil',
      kind: 'system',
      label: hostile,
    }
    const label = itemFields({ change, before: null }, byKey, tm, t).find(
      (f) => f.name === tm.label,
    )
    expect(label).toEqual({ name: tm.label, before: null, after: hostile })
  })
})

describe('cardOperation', () => {
  it('maps the statuses to the card’s and says why where there is something to say', () => {
    const failed = item(1, createPayments, {
      status: 'failed',
      failure: 'invalid',
      problems: [{ code: 'duplicate_key', message: 'x' }],
    })
    expect(cardOperation(failed, context([failed]))).toMatchObject({
      status: 'failed',
      reason: tm.problems.duplicate_key,
    })
    const refused = item(2, addToView, { status: 'rejected', blocksResend: true })
    expect(cardOperation(refused, context([refused]))).toMatchObject({
      status: 'refused',
      resendable: true,
    })
    expect(cardOperation(refused, context([refused])).reason).toBeUndefined()
    const open = { ...refused, blocksResend: false }
    expect(cardOperation(open, context([open]))).toMatchObject({
      status: 'refused',
      resendable: false,
      reason: t.notBlocking,
    })
    const stale = item(3, createPayments, { status: 'stale' })
    expect(cardOperation(stale, context([stale], { proposalStatus: 'superseded' })).reason).toBe(
      t.superseded,
    )
  })

  it('offers Edit only for a pending operation with texts the API lets the owner edit', () => {
    expect(cardOperation(item(1, createPayments), context([])).editable).toBe(true)
    expect(cardOperation(item(1, addToView), context([])).editable).toBe(false)
    expect(
      cardOperation(item(1, createPayments, { status: 'accepted' }), context([])).editable,
    ).toBe(false)
  })
})

describe('editable texts', () => {
  it('follows the API: an update edits only the texts it sends, a relation never its label', () => {
    expect(editableTexts(createPayments)).toEqual(['label', 'description', 'technology'])
    expect(
      editableTexts({ op: 'update_element', key: 'payments', description: 'Takes payments' }),
    ).toEqual(['description'])
    expect(
      editableTexts({ op: 'create_relation', fromKey: 'a', toKey: 'b', label: 'calls' }),
    ).toEqual(['technology'])
    expect(
      editableTexts({
        op: 'update_relation',
        fromKey: 'a',
        toKey: 'b',
        label: '',
        interaction: 'sync',
      }),
    ).toEqual([])
    expect(editableTexts({ op: 'deprecate_element', key: 'a' })).toEqual([])
  })

  it('sends the editable texts only, an emptied description or technology cleared', () => {
    expect(
      editBody(createPayments, { label: ' Billing ', description: '', technology: 'Go' }),
    ).toEqual({ label: 'Billing', description: null, technology: 'Go' })
    expect(
      editBody(
        { op: 'update_element', key: 'payments', technology: 'Go' },
        { label: 'ignored', description: 'ignored', technology: '' },
      ),
    ).toEqual({ technology: null })
  })
})

describe('itemFields', () => {
  it('compares the target as stored at the sending with the operation applied to it', () => {
    const before = {
      key: 'payments',
      kind: 'container' as const,
      label: 'Payments',
      technology: 'Java',
      status: 'current' as const,
      tags: [],
      links: [],
    }
    const change: ModelChange = { op: 'update_element', key: 'payments', technology: 'Go' }
    expect(itemFields({ change, before }, byKey, tm, t)).toEqual([
      { name: tm.technology, before: 'Java', after: 'Go' },
    ])
    expect(
      itemFields({ change: { op: 'deprecate_element', key: 'payments' }, before }, byKey, tm, t),
    ).toEqual([{ name: tm.status, before: 'Current', after: 'Deprecated' }])
  })

  it('shows a creation from nothing and a removed relation to nothing', () => {
    const created = itemFields({ change: createPayments, before: null }, labels, tm, t)
    expect(created).toContainEqual({ name: tm.label, before: null, after: 'Payments' })
    expect(created).toContainEqual({ name: tm.parent, before: null, after: 'Shop' })
    const relation = { fromKey: 'a', toKey: 'b', label: 'calls', technology: 'HTTP' }
    expect(
      itemFields(
        { change: { op: 'remove_relation', ...relation }, before: relation },
        byKey,
        tm,
        t,
      ),
    ).toEqual([
      { name: tm.label, before: 'calls', after: null },
      { name: tm.technology, before: 'HTTP', after: null },
    ])
  })

  it('changes no field for a view operation', () => {
    expect(itemFields({ change: addToView, before: null }, byKey, tm, t)).toEqual([])
  })

  it('shows the pattern a link_code writes and how it matches', () => {
    const change: ModelChange = {
      op: 'link_code',
      key: 'payments',
      codeKeyPattern: 'domain:apps/api/app/payments',
      match: 'exact',
    }
    expect(itemFields({ change, before: null }, byKey, tm, t)).toEqual([
      { name: t.codeKeyPattern, before: null, after: 'domain:apps/api/app/payments' },
      { name: t.match, before: null, after: t.matches.exact },
    ])
  })
})

describe('a pending link_code', () => {
  it('waits for a decision like any other operation, with no sentence of its own', () => {
    const link = item(1, {
      op: 'link_code',
      key: 'payments',
      codeKeyPattern: 'app:apps/api',
      match: 'exact',
    })
    expect(cardOperation(link, context([link])).reason).toBeUndefined()
  })
})

describe('modelBefore', () => {
  it('adds what the pending operations before it create, for the view preview', () => {
    const model = { elements: [], relations: [] }
    const create = item(1, createPayments)
    const add = item(2, addToView)
    expect(modelBefore(model, add, [create, add]).elements.map((e) => e.key)).toEqual(['payments'])
    const accepted = { ...create, status: 'accepted' as const }
    expect(modelBefore(model, add, [accepted, add]).elements).toEqual([])
  })
})

describe('concernsElement', () => {
  const element = { id: 4, key: 'payments' }
  it('finds an operation by its target or by a key it names', () => {
    expect(concernsElement({ elementId: 4, change: addToView }, element)).toBe(true)
    expect(concernsElement({ elementId: null, change: addToView }, element)).toBe(true)
    expect(
      concernsElement(
        {
          elementId: null,
          change: { op: 'create_relation', fromKey: 'api', toKey: 'payments', label: '' },
        },
        element,
      ),
    ).toBe(true)
    expect(
      concernsElement(
        { elementId: null, change: { op: 'deprecate_element', key: 'api' } },
        element,
      ),
    ).toBe(false)
  })
})

describe('after a decision', () => {
  const proposal = (id: number, statuses: ItemRead['status'][]) =>
    ({
      id,
      items: statuses.map((status, index) => item(index + 1, createPayments, { status })),
    }) as unknown as Proposal

  it('puts the answered proposal in place in the pending list, keeping the others', () => {
    const before = { data: [proposal(1, ['pending']), proposal(2, ['pending'])], total: 2 }
    const answered = proposal(2, ['accepted'])
    const after = withProposal(before, answered)
    expect(after?.data.map((p) => p.id)).toEqual([1, 2])
    expect(after?.data[1]).toBe(answered)
    expect(after?.data[0]).toBe(before.data[0])
    expect(after?.total).toBe(2)
    expect(withProposal(undefined, answered)).toBeUndefined()
  })

  it('says whether the decided operations show decided', () => {
    expect(decisionShown(proposal(1, ['pending', 'pending']), [1])).toBe(false)
    expect(decisionShown(proposal(1, ['accepted', 'pending']), [1])).toBe(true)
    expect(decisionShown(proposal(1, ['rejected', 'pending']), [1, 2])).toBe(false)
    expect(decisionShown(proposal(1, ['rejected', 'rejected']), [1, 2])).toBe(true)
  })

  it('says whether a refusal proposed again shows lifted', () => {
    const shownWith = (rest: Partial<ItemRead>) =>
      ({ id: 1, items: [item(1, createPayments, rest)] }) as unknown as Proposal
    expect(resendShown(shownWith({ status: 'rejected', blocksResend: true }), 1)).toBe(false)
    expect(resendShown(shownWith({ status: 'rejected', blocksResend: false }), 1)).toBe(true)
    expect(resendShown(shownWith({ status: 'stale', blocksResend: true }), 1)).toBe(true)
    expect(resendShown(shownWith({ status: 'rejected', blocksResend: true }), 2)).toBe(true)
  })
})

describe('problemText', () => {
  it('has a sentence of its own, in each language, for every code the review can attach', () => {
    for (const code of PROPOSAL_PROBLEM_CODES) {
      const said = problemText({ code, message: 'The API’s English.' }, fr.proposals, fr.model)
      expect(said).not.toBe('The API’s English.')
      expect(said).toBe(fr.proposals.problems[code])
      expect(problemText({ code }, t, tm)).toBe(t.problems[code])
    }
  })

  it('never reads a code of the model’s as one of the review’s', () => {
    const model = new Set<string>(MODEL_PROBLEM_CODES)
    expect(PROPOSAL_PROBLEM_CODES.filter((code) => model.has(code))).toEqual([])
  })

  it('says a failed operation’s problems in words, not as the API sent them', () => {
    const failed = item(1, createPayments, {
      status: 'failed',
      failure: 'not_found',
      problems: [{ code: 'target_missing', message: 'What this operation changes is gone.' }],
    })
    expect(cardOperation(failed, context([failed], { t: fr.proposals })).reason).toBe(
      fr.proposals.problems.target_missing,
    )
  })
})

describe('proposalErrorMessage', () => {
  const refusal = (status: number, body: unknown) =>
    Object.assign(new TuyauError(`Request failed with status ${String(status)}`), {
      kind: 'http' as const,
      status,
      response: body,
    })

  it('says each refusal in the owner’s language, not the API’s', () => {
    expect(
      proposalErrorMessage(
        refusal(409, { error: { code: 'depends_on', message: 'x', positions: [0, 2] } }),
        fr.proposals,
        fr.model,
      ),
    ).toBe(fr.proposals.errors.dependsOn('n° 1, n° 3'))
    expect(
      proposalErrorMessage(refusal(409, { error: { code: 'stale', message: 'x' } }), t, tm),
    ).toBe(t.errors.stale)
    expect(
      proposalErrorMessage(refusal(409, { error: { code: 'not_pending', message: 'x' } }), t, tm),
    ).toBe(t.errors.notPending)
    expect(proposalErrorMessage(refusal(404, { error: { message: 'x' } }), t, tm)).toBe(
      t.errors.gone,
    )
  })

  it('lists the problems of an operation that cannot apply or texts that cannot be kept', () => {
    const failed = refusal(422, {
      error: {
        code: 'failed',
        message: 'x',
        failure: 'conflict',
        problems: [
          { code: 'duplicate_key', message: 'Duplicate.' },
          { code: 'model_full', message: 'The model holds as many elements as it may.' },
          { code: 'view_not_linked', message: 'Not linked.' },
        ],
      },
    })
    expect(proposalErrorMessage(failed, fr.proposals, fr.model)).toBe(
      [
        fr.proposals.failures.conflict,
        fr.model.problems.duplicate_key,
        fr.proposals.problems.model_full,
        fr.proposals.problems.view_not_linked,
      ].join(' '),
    )
    const invalid = refusal(422, {
      error: {
        code: 'invalid_edit',
        message: 'x',
        problems: [
          { code: 'secret_like', message: 'changes[0].label looks like a key.' },
          { code: 'invalid_input', message: 'label: Too long' },
        ],
      },
    })
    expect(proposalErrorMessage(invalid, fr.proposals, fr.model)).toBe(
      [
        fr.proposals.errors.invalidEdit,
        fr.proposals.problems.secret_like,
        fr.proposals.problems.invalid_input,
      ].join(' '),
    )
  })

  it('keeps the API’s sentence only for a problem code it does not know', () => {
    const failed = refusal(422, {
      error: {
        code: 'failed',
        message: 'x',
        failure: 'invalid',
        problems: [{ code: 'some_new_code', message: 'Something new.' }],
      },
    })
    expect(proposalErrorMessage(failed, t, tm)).toBe(`${t.failures.invalid} Something new.`)
  })

  it('falls back on the API’s message for anything else', () => {
    expect(proposalErrorMessage(refusal(500, { error: { message: 'Boom.' } }), t, tm)).toBe('Boom.')
  })
})

describe('draftable', () => {
  const proposal = (origin: 'agent' | 'code', items: ItemRead[], status = 'pending' as const) => ({
    origin,
    status,
    items,
  })
  const createRelation: ModelChange = {
    op: 'create_relation',
    fromKey: 'shop',
    toKey: 'payments',
    label: 'pays with',
  }

  it('offers it on a code map’s pending proposal with a pending creation only', () => {
    expect(draftable(proposal('code', [item(1, createPayments)]))).toBe(true)
    expect(draftable(proposal('code', [item(1, addToView), item(2, createRelation)]))).toBe(true)
    expect(draftable(proposal('agent', [item(1, createPayments)]))).toBe(false)
    expect(draftable(proposal('code', [item(1, addToView)]))).toBe(false)
    expect(draftable(proposal('code', [item(1, createPayments, { status: 'accepted' })]))).toBe(
      false,
    )
    expect(
      draftable({ ...proposal('code', [item(1, createPayments)]), status: 'superseded' as const }),
    ).toBe(false)
  })
})

describe('draftErrorMessage', () => {
  const refusal = (status: number, body: unknown) =>
    Object.assign(new TuyauError(`Request failed with status ${String(status)}`), {
      kind: 'http' as const,
      status,
      response: body,
    })
  /** Says a provider failure as its kind and reason, to see which way it went. */
  const describeProvider = (failure: ProviderCallFailure) =>
    failure.kind === 'provider' ? `provider:${failure.reason}` : failure.kind

  it('says each refusal of the proposal by its code, in the owner’s language', () => {
    for (const code of DRAFT_ERROR_CODES) {
      expect(
        draftErrorMessage(refusal(409, { error: { code, message: 'x' } }), t, describeProvider),
      ).toBe(t.drafts.errors[code])
      expect(
        draftErrorMessage(
          refusal(409, { error: { code, message: 'x' } }),
          fr.proposals,
          describeProvider,
        ),
      ).toBe(fr.proposals.drafts.errors[code])
    }
    expect(
      draftErrorMessage(refusal(404, { error: { message: 'Not found' } }), t, describeProvider),
    ).toBe(t.drafts.errors.unavailable)
  })

  it('says a provider’s failure the way every other model call does', () => {
    expect(
      draftErrorMessage(
        refusal(502, { error: { message: 'x' }, reason: 'timeout' }),
        t,
        describeProvider,
      ),
    ).toBe('provider:timeout')
    expect(
      draftErrorMessage(refusal(422, { error: { message: 'No key saved.' } }), t, describeProvider),
    ).toBe('refused')
    expect(draftErrorMessage(new Error('offline'), t, describeProvider)).toBe('other')
  })
})

describe('the drafts’ result line', () => {
  it('counts with each language’s plural rules and says only what happened', () => {
    expect(t.drafts.result(1, 0, 0)).toBe('Texts drafted for 1 operation.')
    expect(t.drafts.result(3, 1, 2)).toBe(
      'Texts drafted for 3 operations. 1 text of the model was set aside (empty, holding an address or looking like a secret). 2 operations were left out: the request would have been too long.',
    )
    expect(t.drafts.result(0, 0, 0)).toBe('No text was drafted.')
    expect(fr.proposals.drafts.result(1, 0, 1)).toBe(
      'Textes rédigés pour 1 opération. 1 opération a été laissée de côté : la demande aurait été trop longue.',
    )
    expect(fr.proposals.drafts.result(2, 2, 0)).toBe(
      'Textes rédigés pour 2 opérations. 2 textes du modèle ont été écartés (vides, contenant une adresse ou ressemblant à un secret).',
    )
  })
})
