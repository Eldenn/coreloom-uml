import { describe, expect, it, vi } from 'vitest'

import { en, fr } from '@/messages'

// The client reads the deployment's settings on `window` when it loads; Node has no `window`.
vi.hoisted(() => {
  vi.stubGlobal('window', {})
})

const {
  addPattern,
  CODE_LINK_REFUSAL_CODES,
  CodeLinkRefusedError,
  codeLinksErrorMessage,
  DISMISSED_MAX,
  dismissedIn,
  refusalField,
  removePattern,
  shownSuggestions,
  suggestionId,
  withDismissal,
} = await import('@/lib/model-code-links')

const payments = { elementId: 7, codeKey: 'domain:apps/api/app/payments' }
const api = { elementId: 3, codeKey: 'app:apps/api' }

describe('suggestionId', () => {
  it('is the element and the code key, whatever else the suggestion says', () => {
    expect(suggestionId({ ...payments, reason: 'key' } as typeof payments)).toBe(
      suggestionId({ ...payments, reason: 'label' } as typeof payments),
    )
    expect(suggestionId(payments)).not.toBe(suggestionId({ ...payments, elementId: 8 }))
    expect(suggestionId(payments)).not.toBe(suggestionId({ ...payments, codeKey: 'app:apps/web' }))
  })

  it('never mixes up an element id with a code key holding digits', () => {
    expect(suggestionId({ elementId: 1, codeKey: '2:x' })).not.toBe(
      suggestionId({ elementId: 12, codeKey: ':x' }),
    )
  })
})

describe('dismissed suggestions', () => {
  it('hides a dismissed suggestion for that project and map only', () => {
    const raw = withDismissal(null, 1, 3, payments)
    expect(dismissedIn(raw, 1, 3)).toEqual(new Set([suggestionId(payments)]))
    // A newer map offers it again; another project never sees it.
    expect(dismissedIn(raw, 1, 4).size).toBe(0)
    expect(dismissedIn(raw, 2, 3).size).toBe(0)
  })

  it('keeps every earlier dismissal, each once', () => {
    let raw = withDismissal(null, 1, 3, payments)
    raw = withDismissal(raw, 1, 4, api)
    raw = withDismissal(raw, 1, 3, payments)
    expect(dismissedIn(raw, 1, 3)).toEqual(new Set([suggestionId(payments)]))
    expect(dismissedIn(raw, 1, 4)).toEqual(new Set([suggestionId(api)]))
    expect(JSON.parse(raw)).toHaveLength(2)
  })

  it('keeps at most DISMISSED_MAX, dropping the oldest', () => {
    let raw: string | null = null
    for (let elementId = 0; elementId <= DISMISSED_MAX; elementId++)
      raw = withDismissal(raw, 1, 3, { elementId, codeKey: 'app:apps/api' })
    const kept = dismissedIn(raw, 1, 3)
    expect(kept.size).toBe(DISMISSED_MAX)
    expect(kept.has(suggestionId({ elementId: 0, codeKey: 'app:apps/api' }))).toBe(false)
    expect(kept.has(suggestionId({ elementId: DISMISSED_MAX, codeKey: 'app:apps/api' }))).toBe(true)
  })

  it('reads a corrupt entry as none, and starts it again on the next dismissal', () => {
    for (const raw of ['not json', '{"a":1}', 'null', '[[1,3,"7","x"],[1],"x"]']) {
      expect(dismissedIn(raw, 1, 3).size).toBe(0)
      expect(dismissedIn(withDismissal(raw, 1, 3, payments), 1, 3)).toEqual(
        new Set([suggestionId(payments)]),
      )
    }
  })

  it('keeps the valid dismissals of an entry partly corrupt', () => {
    const raw = JSON.stringify([[1, 3, 7, payments.codeKey], 'junk', [1, 3, 3]])
    expect(dismissedIn(raw, 1, 3)).toEqual(new Set([suggestionId(payments)]))
  })

  it('lists the suggestions not dismissed, in their order', () => {
    const dismissed = dismissedIn(withDismissal(null, 1, 3, payments), 1, 3)
    expect(shownSuggestions([payments, api], dismissed)).toEqual([api])
  })
})

describe('patterns', () => {
  it('adds a pattern once, trimmed, the set sorted', () => {
    expect(addPattern(['domain:b'], ' app:a ')).toEqual(['app:a', 'domain:b'])
    expect(addPattern(['app:a'], 'app:a')).toEqual(['app:a'])
    expect(addPattern(['app:a'], '  ')).toEqual(['app:a'])
  })

  it('removes a pattern, and nothing else', () => {
    expect(removePattern(['app:a', 'domain:b'], 'app:a')).toEqual(['domain:b'])
    expect(removePattern(['app:a'], 'app:z')).toEqual(['app:a'])
  })
})

describe('refusalField', () => {
  const sent = ['app:apps/api', 'domain:apps/api/app/payments']

  it('names the pattern of the field refused, with its code', () => {
    expect(
      refusalField(
        { error: { message: 'Held by Billing.', field: 'patterns.1', code: 'pattern_held' } },
        sent,
      ),
    ).toEqual({ code: 'pattern_held', pattern: 'domain:apps/api/app/payments' })
    expect(
      refusalField(
        { error: { message: 'Not a key.', field: 'patterns.0', code: 'invalid_pattern' } },
        sent,
      ),
    ).toEqual({ code: 'invalid_pattern', pattern: 'app:apps/api' })
  })

  it('keeps no code it does not know, and no pattern the field does not name', () => {
    expect(
      refusalField({ error: { message: 'No.', field: 'patterns.9', code: 'other' } }, sent),
    ).toEqual({ code: null, pattern: null })
    expect(refusalField({ error: { message: 'No.', field: 'other' } }, sent)).toEqual({
      code: null,
      pattern: null,
    })
  })

  it('reads nothing from another body', () => {
    expect(refusalField({ errors: [{ message: 'Required', field: 'patterns' }] }, sent)).toBeNull()
    expect(refusalField(undefined, sent)).toBeNull()
    expect(refusalField({ error: 'nope' }, sent)).toBeNull()
  })
})

describe('codeLinksErrorMessage', () => {
  const t = en.model.codeLinks

  it('says a known refusal in the owner’s language, never the API’s English', () => {
    const held = new CodeLinkRefusedError('pattern_held', 'app:apps/api')
    expect(codeLinksErrorMessage(held, fr.model.codeLinks)).toBe(
      fr.model.codeLinks.refused('app:apps/api', fr.model.codeLinks.refusals.pattern_held),
    )
    const invalid = new CodeLinkRefusedError('invalid_pattern', null)
    expect(codeLinksErrorMessage(invalid, t)).toBe(t.refusals.invalid_pattern)
  })

  it('falls back to the generic sentence for a refusal without a known code', () => {
    expect(codeLinksErrorMessage(new CodeLinkRefusedError(null, 'app:apps/api'), t)).toBe(t.failed)
    expect(codeLinksErrorMessage(new Error('boom'), t)).toBe('boom')
  })

  it('has a sentence for every code, in each language', () => {
    for (const code of CODE_LINK_REFUSAL_CODES) {
      expect(en.model.codeLinks.refusals[code]).toBeTruthy()
      expect(fr.model.codeLinks.refusals[code]).not.toBe(en.model.codeLinks.refusals[code])
    }
  })
})
