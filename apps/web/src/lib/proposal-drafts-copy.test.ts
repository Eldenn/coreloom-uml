import { describe, expect, it } from 'vitest'

import { en, fr } from '@/messages'

// What "Draft the texts" says once the owner's model answered, or when a second click finds
// nothing left (`proposal-drafts.tsx`, `draftErrorMessage`).
const t = en.proposals.drafts
const tf = fr.proposals.drafts

const counts = (drafted: number, kept: number, dropped: number, omitted: number) => ({
  drafted,
  kept,
  dropped,
  omitted,
})

describe('the drafts’ result line', () => {
  it('counts with each language’s plural rules and says only what happened', () => {
    expect(t.result(counts(1, 0, 0, 0))).toBe('Texts drafted for 1 operation.')
    expect(t.result(counts(3, 0, 1, 2))).toBe(
      'Texts drafted for 3 operations. 1 text of the model was set aside (empty, holding an address or looking like a secret). 2 operations were left out: the request would have been too long.',
    )
    expect(t.result(counts(0, 0, 0, 0))).toBe('No text was drafted.')
    expect(tf.result(counts(1, 0, 0, 1))).toBe(
      'Textes rédigés pour 1 opération. 1 opération a été laissée de côté : la demande aurait été trop longue.',
    )
    expect(tf.result(counts(2, 0, 2, 0))).toBe(
      'Textes rédigés pour 2 opérations. 2 textes du modèle ont été écartés (vides, contenant une adresse ou ressemblant à un secret).',
    )
  })

  it('says the owner’s own texts were left as they are, and only those', () => {
    expect(t.result(counts(2, 1, 0, 0))).toBe(
      'Texts drafted for 2 operations. 1 text you wrote was left as it is.',
    )
    expect(t.result(counts(0, 4, 0, 0))).toBe(
      'No text was drafted. 4 texts you wrote were left as they are.',
    )
    expect(t.result(counts(1, 1234, 0, 0))).toBe(
      'Texts drafted for 1 operation. 1,234 texts you wrote were left as they are.',
    )
    expect(tf.result(counts(1, 1, 0, 0))).toBe(
      'Textes rédigés pour 1 opération. 1 texte que vous avez écrit a été laissé tel quel.',
    )
    expect(tf.result(counts(0, 3, 0, 0))).toBe(
      'Aucun texte n’a été rédigé. 3 textes que vous avez écrits ont été laissés tels quels.',
    )
    // An earlier draft is the source's text, drafted again: never named as kept.
    expect(t.result(counts(2, 1, 0, 0))).not.toMatch(/earlier draft/)
    expect(tf.result(counts(1, 1, 0, 0))).not.toMatch(/rédaction précédente/)
  })
})

describe('a click with nothing left', () => {
  it('says the owner wrote every text, not that the proposal has none', () => {
    expect(t.errors.nothing_to_draft).toMatch(/^You wrote every text/)
    expect(tf.errors.nothing_to_draft).toMatch(/^Vous avez écrit vous-même tous les textes/)
  })
})
