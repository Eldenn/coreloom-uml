// What the architecture editor hands coreloom-ui's workspace for a view linked to the project's
// model, worked out from the model and the view's text: the palette's elements (with their
// relations, by key), the view's linked elements (`linkedKeys`, the rule the API hydrates and
// indexes with), and the boxes just drawn that took a model key with a number after it, of which
// the person is told that the model may already hold them. Pure.
import {
  linkedKeys,
  type ModelElementKind,
  parseDiagramText,
  type UmlSpec,
} from '@coreloom-uml/uml'

import type { DiagramFormat, DiagramModelElement } from '@/components/diagram-editor'

/** What this reads of the model's elements. */
export interface PaletteSourceElement {
  id: number
  key: string
  kind: ModelElementKind
  parentId: number | null
  label: string
  description: string | null
  technology: string | null
  external: boolean
  shape: 'box' | 'database' | 'queue' | null
}

/** What this reads of the model's relations. */
export interface PaletteSourceRelation {
  fromId: number
  toId: number
  label: string
  technology: string | null
}

/** The model's elements as the editor's Model elements palette lists them, each with its relations. */
export function paletteElements(model: {
  elements: readonly PaletteSourceElement[]
  relations: readonly PaletteSourceRelation[]
}): DiagramModelElement[] {
  const keyOf = new Map(model.elements.map((element) => [element.id, element.key]))
  return model.elements.map((element) => {
    const parent = element.parentId === null ? undefined : keyOf.get(element.parentId)
    const relations = model.relations.flatMap((relation) => {
      const to = keyOf.get(relation.toId)
      if (relation.fromId !== element.id || to === undefined) return []
      return [
        {
          to,
          ...(relation.label ? { label: relation.label } : {}),
          ...(relation.technology ? { technology: relation.technology } : {}),
        },
      ]
    })
    return {
      id: element.key,
      kind: element.kind,
      label: element.label,
      ...(element.description ? { description: element.description } : {}),
      ...(element.technology ? { technology: element.technology } : {}),
      ...(element.external ? { external: true } : {}),
      ...(element.shape ? { shape: element.shape } : {}),
      ...(parent === undefined ? {} : { parent }),
      ...(relations.length > 0 ? { relations } : {}),
    }
  })
}

/** The ids of a view's elements that are elements of the model; none while its text does not read. */
export function viewLinked(
  value: string,
  format: DiagramFormat,
  elements: readonly Pick<PaletteSourceElement, 'key' | 'kind'>[],
): string[] {
  const diagram = parseDiagramText(value, format).diagram
  return diagram ? [...linkedKeys(diagram, { elements })] : []
}

/** A box just drawn under another id because its own was a model key (`payments2`). */
export interface ReservedClash {
  /** Its id in the view. */
  id: string
  /** Its name in the view. */
  label: string
  /** The model's key it would have taken. */
  key: string
}

/**
 * The model key `id` was numbered from (`payments2` → `payments`), if any: the prefixes left by
 * removing its trailing digits one at a time, longest first, so a key that ends with a digit is
 * found too (`db12` → `db1`).
 */
export function numberedFrom(id: string, keys: ReadonlySet<string>): string | undefined {
  for (let end = id.length; end > 1 && /\d/.test(id.charAt(end - 1)); end--) {
    const prefix = id.slice(0, end - 1)
    if (keys.has(prefix)) return prefix
  }
  return undefined
}

/**
 * The C4 elements of `after` that `before` did not have and whose id is a key of the model with a
 * number after it: the editor gave them another id because the model holds the key
 * (`reservedIds`), so they are not linked, though the person may have meant the model's element.
 */
export function reservedClashes(
  before: UmlSpec | null,
  after: UmlSpec,
  keys: readonly string[],
): ReservedClash[] {
  if (after.kind !== 'c4') return []
  const known = new Set(before?.kind === 'c4' ? before.elements.map((e) => e.id) : [])
  const modelKeys = new Set(keys)
  return after.elements.flatMap((element) => {
    if (known.has(element.id) || modelKeys.has(element.id)) return []
    const key = numberedFrom(element.id, modelKeys)
    return key === undefined ? [] : [{ id: element.id, label: element.label, key }]
  })
}
