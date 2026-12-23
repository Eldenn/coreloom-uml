import { TuyauError } from '@tuyau/core/client'
import { describe, expect, it, vi } from 'vitest'

import { en, fr } from '@/messages'

// The client reads the deployment's settings on `window` when it loads, and the autosave pulls in
// the editor: neither is what this test is about, and Node has no `window`.
vi.hoisted(() => {
  vi.stubGlobal('window', {})
})
vi.mock('@/lib/use-diagram-autosave', () => ({ UnsavedViewsError: class extends Error {} }))

const { adoptionErrorMessage } = await import('@/model/model-errors')

const refusal = (status: number, body: unknown) =>
  Object.assign(new TuyauError(`Request failed with status ${String(status)}`), {
    kind: 'http' as const,
    status,
    response: body,
  })

describe('adoptionErrorMessage', () => {
  it('says a refused item in the owner’s language, not the API’s', () => {
    const error = refusal(422, {
      error: { code: 'parent_first', message: 'Create shop, the frame api is drawn in, first.' },
    })
    expect(adoptionErrorMessage(error, fr.model)).toBe(fr.model.adoption.refusals.parent_first)
    expect(adoptionErrorMessage(error, en.model)).toBe(en.model.adoption.refusals.parent_first)
  })

  it('says a view gone meanwhile in the owner’s language', () => {
    const error = refusal(404, { error: { code: 'view_not_found', message: 'View not found' } })
    expect(adoptionErrorMessage(error, fr.model)).toMatch(/^Cette vue n’est plus à adopter/)
    expect(adoptionErrorMessage(error, en.model)).toMatch(/^This view is no longer to adopt/)
  })

  it('says a link refused for its collisions with the link’s words', () => {
    const error = refusal(409, { error: { code: 'collisions', message: 'x', collisions: [] } })
    expect(adoptionErrorMessage(error, fr.model)).toBe(fr.model.adoption.linkRefused)
  })

  it('falls back on what the model’s routes say otherwise', () => {
    const invalid = refusal(422, { error: { problems: [{ code: 'duplicate_key' }] } })
    expect(adoptionErrorMessage(invalid, fr.model)).toBe(fr.model.problems.duplicate_key)
    const other = refusal(409, { error: { message: 'The model is full.' } })
    expect(adoptionErrorMessage(other, fr.model)).toBe('The model is full.')
  })
})
