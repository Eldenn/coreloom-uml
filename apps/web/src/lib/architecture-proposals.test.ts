import type { ModelChange } from '@coreloom-uml/uml'
import { TuyauError } from '@tuyau/core/client'
import { describe, expect, it, vi } from 'vitest'

import type { ItemRead, OperationContext } from '@/lib/architecture-proposals'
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
  editBody,
  editableTexts,
  evidenceHref,
  itemFields,
  modelBefore,
  proposalErrorMessage,
} = await import('@/lib/architecture-proposals')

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
  commitSha: null,
  t,
  tm,
  ...extra,
})

describe('blockingItems', () => {
  it('lists the operations it needs that are not accepted yet', () => {
    const create = item(1, createPayments)
    const add = item(2, addToView, { dependsOn: [1] })
    expect(blockingItems(add, [create, add])).toEqual([create])
    const accepted = { ...create, status: 'accepted' as const }
    expect(blockingItems(add, [accepted, add])).toEqual([])
  })

  it('keeps a dependency that went stale or failed: it can never be accepted', () => {
    const create = item(1, createPayments, { status: 'stale' })
    const add = item(2, addToView, { dependsOn: [1] })
    expect(blockingItems(add, [create, add])).toEqual([create])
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

describe('evidenceHref', () => {
  const follow = { repositoryUrl: 'https://github.com/acme/shop' }
  const sha = 'abcdef1234567'

  it('opens the file at the commit in the repository the project follows', () => {
    expect(evidenceHref({ path: 'src/orders/service.ts', line: 42 }, follow, sha)).toBe(
      'https://github.com/acme/shop/blob/abcdef1234567/src/orders/service.ts#L42',
    )
    expect(evidenceHref({ path: 'README.md' }, follow, sha)).toBe(
      'https://github.com/acme/shop/blob/abcdef1234567/README.md',
    )
  })

  it('links nothing without a followed repository or a commit', () => {
    expect(evidenceHref({ path: 'a.ts' }, null, sha)).toBeNull()
    expect(evidenceHref({ path: 'a.ts' }, undefined, sha)).toBeNull()
    expect(evidenceHref({ path: 'a.ts' }, follow, null)).toBeNull()
    expect(evidenceHref({ path: 'a.ts' }, follow, 'main')).toBeNull()
  })

  it('never takes its host from the evidence: only a github.com repository is linked', () => {
    expect(evidenceHref({ path: 'a.ts' }, { repositoryUrl: 'https://evil.test/a/b' }, sha)).toBe(
      null,
    )
    expect(
      evidenceHref({ path: 'a.ts' }, { repositoryUrl: 'javascript:alert(1)//github.com/a/b' }, sha),
    ).toBeNull()
    const href = evidenceHref({ path: 'https://evil.test/x' }, follow, sha)
    expect(href).toBeNull()
  })

  it('encodes each segment of the path and refuses one that climbs out', () => {
    expect(evidenceHref({ path: 'docs/a b#c?.md' }, follow, sha)).toBe(
      'https://github.com/acme/shop/blob/abcdef1234567/docs/a%20b%23c%3F.md',
    )
    expect(evidenceHref({ path: '../secrets' }, follow, sha)).toBeNull()
    expect(evidenceHref({ path: '/etc/passwd' }, follow, sha)).toBeNull()
  })

  it('hands the card a link only where one is built', () => {
    const change: ModelChange = {
      ...createPayments,
      evidence: [{ path: 'src/pay.ts', line: 3 }],
    }
    const withFollow = cardOperation(item(1, change), context([], { follow, commitSha: sha }))
    expect(withFollow.evidence).toEqual([
      {
        path: 'src/pay.ts',
        line: 3,
        href: 'https://github.com/acme/shop/blob/abcdef1234567/src/pay.ts#L3',
      },
    ])
    const without = cardOperation(item(1, change), context([]))
    expect(without.evidence).toEqual([{ path: 'src/pay.ts', line: 3 }])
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
    expect(cardOperation(refused, context([refused]))).toMatchObject({ status: 'refused' })
    expect(cardOperation(refused, context([refused])).reason).toBeUndefined()
    const open = { ...refused, blocksResend: false }
    expect(cardOperation(open, context([open])).reason).toBe(t.notBlocking)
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
    ).toBe(fr.proposals.errors.dependsOn('#1, #3'))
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
        failure: 'invalid',
        problems: [
          { code: 'duplicate_key', message: 'Duplicate.' },
          { code: 'other', message: 'Other.' },
        ],
      },
    })
    expect(proposalErrorMessage(failed, t, tm)).toBe(
      `${t.failures.invalid} ${tm.problems.duplicate_key} Other.`,
    )
    const invalid = refusal(422, {
      error: {
        code: 'invalid_edit',
        message: 'x',
        problems: [{ code: 'secret_like', message: 'Looks like a key.' }],
      },
    })
    expect(proposalErrorMessage(invalid, t, tm)).toBe(`${t.errors.invalidEdit} Looks like a key.`)
  })

  it('falls back on the API’s message for anything else', () => {
    expect(proposalErrorMessage(refusal(500, { error: { message: 'Boom.' } }), t, tm)).toBe('Boom.')
  })
})
