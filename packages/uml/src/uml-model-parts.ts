// Which model element a part of a view names. A decision names a part of a view by its type and
// its one line (`umlParts`); when that part is an element of a linked view, it can name the model
// element itself, which survives a rename where a line doesn't.
import type { UmlSpec } from './uml.ts'
import type { ModelElement } from './uml-model.ts'
import { linkedKeys } from './uml-model-views.ts'
import { umlElementNames } from './uml-parts.ts'

/**
 * The key of the model element an `element` part of `label` names in `view`, or null. The view
 * is read as it is served (hydrated: what the owner saw when the part was named). Exactly one
 * element of the view must go by that line, as `umlParts` names it (a C4 box or frame, a sequence
 * participant), and it must be linked to the model by the rules of `linkedKeys`: a line shared by
 * two elements, an unlinked element, or a view of a kind the model doesn't link answers null.
 */
function linkedElementNamed(
  view: UmlSpec,
  model: { elements: readonly Pick<ModelElement, 'key' | 'kind'>[] },
  label: string,
): string | null {
  if (view.kind !== 'c4' && view.kind !== 'sequence') return null
  const named = [...umlElementNames(view)].filter(([, line]) => line === label)
  const id = named.length === 1 ? named[0]?.[0] : undefined
  return id !== undefined && linkedKeys(view, model).has(id) ? id : null
}

/**
 * The one line that names the element of id `key` in `view` as an `element` part (the reverse of
 * `linkedElementNamed`), or null when the view draws no such element.
 */
function elementPartLabel(view: UmlSpec, key: string): string | null {
  if (view.kind !== 'c4' && view.kind !== 'sequence') return null
  return umlElementNames(view).get(key) ?? null
}

export { elementPartLabel, linkedElementNamed }
