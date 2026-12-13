// Which element of the project's model a part of a linked view is, for the editor's "Open the
// sheet": a C4 element or frame, or a sequence participant, whose id is a key of the model
// (`linkedKeys`, the rule the API hydrates and indexes with). Pure.
import { linkedKeys, type ModelElementKind, type UmlSpec } from '@coreloom-uml/uml'

/** What this reads of the model's elements. */
export interface KeyedElement {
  id: number
  key: string
  kind: ModelElementKind
}

/**
 * The model element's id behind an element of a view (`viewElementId`, its id in the view); null
 * when that element is not linked to the model.
 */
export function linkedElementOf(
  viewElementId: string,
  content: UmlSpec | null,
  elements: readonly KeyedElement[],
): number | null {
  if (content === null || !linkedKeys(content, { elements }).has(viewElementId)) return null
  return elements.find((element) => element.key === viewElementId)?.id ?? null
}
