// Changing an element's key rewrites every place a view names it. The key is the element's id in
// the views, so a rename is the only operation of the model that rewrites views.
import type { C4Diagram, SequenceDiagram, SequenceStep, UmlLayout, UmlSpec } from './uml.ts'
import { isModelKey, MODEL_KEY_PATTERN, type ModelElementKind } from './uml-model.ts'
import { linkedKeys } from './uml-model-views.ts'

const MODEL_RENAME_ERROR_CODES = ['invalid_key', 'key_in_use'] as const
type ModelRenameErrorCode = (typeof MODEL_RENAME_ERROR_CODES)[number]

/** Why `renameKeyInView` refused: the new key is not a key, or another box of the view has it. */
class ModelRenameError extends Error {
  readonly code: ModelRenameErrorCode
  readonly key: string

  constructor(code: ModelRenameErrorCode, key: string) {
    super(
      code === 'invalid_key'
        ? `${key} is not a valid model key (${MODEL_KEY_PATTERN}).`
        : `${key} is already used by another element of the view.`,
    )
    this.name = 'ModelRenameError'
    this.code = code
    this.key = key
  }
}

/** The ids of a view's boxes a key could collide with. */
function nodeIds(view: UmlSpec): Set<string> {
  if (view.kind === 'c4')
    return new Set([...view.elements.map((e) => e.id), ...(view.boundaries ?? []).map((b) => b.id)])
  if (view.kind === 'sequence') return new Set(view.participants.map((p) => p.id))
  return new Set()
}

function renameLayout(layout: UmlLayout, from: string, to: string): UmlLayout {
  return Object.fromEntries(
    Object.entries(layout)
      .filter(([id]) => id !== to)
      .map(([id, point]) => [id === from ? to : id, point]),
  )
}

function renameC4(view: C4Diagram, from: string, to: string): C4Diagram {
  const name = (id: string) => (id === from ? to : id)
  const nameOpt = (id: string | undefined) => (id === undefined ? undefined : name(id))
  return {
    ...view,
    elements: view.elements.map((e) => {
      const boundary = nameOpt(e.boundary)
      return { ...e, id: name(e.id), ...(boundary !== undefined ? { boundary } : {}) }
    }),
    ...(view.boundaries
      ? {
          boundaries: view.boundaries.map((b) => {
            const parent = nameOpt(b.parent)
            return { ...b, id: name(b.id), ...(parent !== undefined ? { parent } : {}) }
          }),
        }
      : {}),
    relations: view.relations.map((r) => ({ ...r, from: name(r.from), to: name(r.to) })),
    ...(view.layout ? { layout: renameLayout(view.layout, from, to) } : {}),
  }
}

function renameStep(step: SequenceStep, name: (id: string) => string): SequenceStep {
  switch (step.type) {
    case 'message':
      return { ...step, from: name(step.from), to: name(step.to) }
    case 'note':
      return { ...step, participants: step.participants.map(name) }
    case 'activation':
      return { ...step, participant: name(step.participant) }
    case 'block':
      return {
        ...step,
        sections: step.sections.map((s) => ({
          ...s,
          steps: s.steps.map((inner) => renameStep(inner, name)),
        })),
      }
  }
}

function renameSequence(view: SequenceDiagram, from: string, to: string): SequenceDiagram {
  const name = (id: string) => (id === from ? to : id)
  return {
    ...view,
    participants: view.participants.map((p) => ({ ...p, id: name(p.id) })),
    steps: view.steps.map((step) => renameStep(step, name)),
  }
}

/**
 * The view with every reference to `oldKey` rewritten to `newKey`: C4 element and boundary ids,
 * `boundary` and `parent`, relation ends and layout entries; sequence participant ids and every
 * step that names one, inside nested blocks too. The view comes back unchanged (the same object)
 * when it doesn't use `oldKey` (and for kinds other than C4 and sequence). Given `kind`, the kind
 * of the model's element `oldKey`, it also comes back unchanged when it does not link that element
 * (`linkedKeys`): a C4 box of that id but another kind is not the element. In a view that links
 * it, every relation touching the box follows, whatever its other end. Throws a
 * `ModelRenameError` when `newKey` is not a valid key (`invalid_key`) or another box of the view
 * already has it (`key_in_use`).
 */
function renameKeyInView(
  view: UmlSpec,
  oldKey: string,
  newKey: string,
  kind?: ModelElementKind,
): UmlSpec {
  const ids = nodeIds(view)
  if (oldKey === newKey || !ids.has(oldKey)) return view
  if (kind && !linkedKeys(view, { elements: [{ key: oldKey, kind }] }).has(oldKey)) return view
  if (!isModelKey(newKey)) throw new ModelRenameError('invalid_key', newKey)
  if (ids.has(newKey)) throw new ModelRenameError('key_in_use', newKey)
  // A deep copy first: the renamed view shares nothing with the input.
  if (view.kind === 'c4') return renameC4(structuredClone(view), oldKey, newKey)
  if (view.kind === 'sequence') return renameSequence(structuredClone(view), oldKey, newKey)
  return view
}

export { MODEL_RENAME_ERROR_CODES, ModelRenameError, type ModelRenameErrorCode, renameKeyInView }
