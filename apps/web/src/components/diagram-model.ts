// Coreloom UI — Diagram model elements. The elements of a model an app shares between its views (a
// project's C4 model: people, systems, containers, components and the relations between them), as
// the diagram editor's palette lists them, and what adding one to a C4 view does: the element,
// placed where it was dropped (or laid out with the rest), and, when asked, its relations to the
// elements the view already shows. Plain functions; the editor applies them as one undo step and
// tells the app what was added. Nothing here fetches: the app hands the list in.
import type { Messages } from '@/lib/i18n'
import type { C4Diagram, C4Element, C4ElementKind, C4Relation, UmlPoint, UmlSpec } from '@/lib/uml'
import { canDelete, deleteItems, takenIds, type UmlSelection } from '@/lib/uml-edit'

/** A relation of a model element, from it to another element of the model. */
interface DiagramModelRelation {
  to: string
  label?: string
  technology?: string
}

/** One element of the app's model, as the palette lists it and a C4 view draws it. */
interface DiagramModelElement {
  /** Its key in the model, and its id once in a view. */
  id: string
  kind: C4ElementKind
  label: string
  description?: string
  technology?: string
  /** Outside what the views are about: another team's system, a customer. */
  external?: boolean
  /** Default: box. */
  shape?: 'box' | 'database' | 'queue'
  /**
   * What holds it in the model (a container's system): added to a view, it goes inside the
   * boundary with that id when the view has one.
   */
  parent?: string
  /** Its relations to other elements of the model, from it. */
  relations?: readonly DiagramModelRelation[]
}

/** What one addition put in the view: the element's id and the relations drawn with it. */
interface DiagramModelAddition {
  element: string
  relations: readonly C4Relation[]
}

/** What the palette narrows the list to: words in a label, an id or a technology, and a kind. */
interface ModelFilter {
  query: string
  kind: C4ElementKind | 'all'
}

/** The elements that match a filter, in the app's order. Case and accents don't count. */
function filterModelElements(
  elements: readonly DiagramModelElement[],
  { query, kind }: ModelFilter,
): DiagramModelElement[] {
  const fold = (text: string) =>
    text
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase()
  const words = fold(query).split(/\s+/).filter(Boolean)
  return elements.filter((e) => {
    if (kind !== 'all' && e.kind !== kind) return false
    const text = fold([e.label, e.id, e.technology ?? ''].join(' '))
    return words.every((w) => text.includes(w))
  })
}

/** The kinds the list holds, in C4's order: the palette offers only these as filters. */
function modelKinds(elements: readonly DiagramModelElement[]): C4ElementKind[] {
  const order: readonly C4ElementKind[] = ['person', 'system', 'container', 'component']
  return order.filter((kind) => elements.some((e) => e.kind === kind))
}

/** The ids a view already uses (elements, boundaries…): an element with one of them is in it. */
function idsInView(diagram: UmlSpec | null): ReadonlySet<string> {
  return diagram ? takenIds(diagram) : new Set()
}

/**
 * Whether two relations are the same one: same ends and same label, the identity of a relation in
 * the shared model. Two relations between the same elements with different labels (spa → api
 * “Uses” and “Calls”) are two relations, so both are drawn.
 */
const sameRelation = (a: C4Relation, b: C4Relation) =>
  a.from === b.from && a.to === b.to && (a.label ?? '') === (b.label ?? '')

function toRelation(from: string, r: DiagramModelRelation): C4Relation {
  return {
    from,
    to: r.to,
    ...(r.label ? { label: r.label } : {}),
    ...(r.technology ? { technology: r.technology } : {}),
  }
}

/**
 * The relations between `element` and the elements a view shows, both ways, read from the model:
 * its own (`relations`) and the other elements' that point to it. Those the view already draws, a
 * relation to itself and a second copy of one are left out.
 */
function relationsToView(
  diagram: C4Diagram,
  element: DiagramModelElement,
  elements: readonly DiagramModelElement[],
): C4Relation[] {
  const shown = new Set(diagram.elements.map((e) => e.id))
  shown.delete(element.id)
  const outgoing = (element.relations ?? [])
    .filter((r) => shown.has(r.to))
    .map((r) => toRelation(element.id, r))
  const incoming = elements
    .filter((other) => other.id !== element.id && shown.has(other.id))
    .flatMap((other) =>
      (other.relations ?? [])
        .filter((r) => r.to === element.id)
        .map((r) => toRelation(other.id, r)),
    )
  const out: C4Relation[] = []
  for (const relation of [...outgoing, ...incoming]) {
    const known = [...diagram.relations, ...out].some((r) => sameRelation(r, relation))
    if (!known) out.push(relation)
  }
  return out
}

/** Where a dropped element lands: its top left a little up and left of the pointer. */
const DROP_OFFSET = { x: 60, y: 20 }

/** The element as a C4 view draws it, inside its parent's boundary when the view has one. */
function toC4Element(diagram: C4Diagram, element: DiagramModelElement): C4Element {
  const { id, kind, label, description, technology, external, shape, parent } = element
  const inside = parent !== undefined && (diagram.boundaries ?? []).some((b) => b.id === parent)
  return {
    id,
    kind,
    label,
    ...(description ? { description } : {}),
    ...(technology ? { technology } : {}),
    ...(external ? { external } : {}),
    ...(shape && shape !== 'box' ? { shape } : {}),
    ...(inside ? { boundary: parent } : {}),
  }
}

/** The top left corner of a frame (a boundary) on the drawing, in diagram coordinates; null if unknown. */
type FrameOrigin = (frame: string) => UmlPoint | null

/** Where to add a model element, and with what. */
interface AddModelOptions {
  /** The whole model: the other elements' relations to this one come from it. */
  elements: readonly DiagramModelElement[]
  /** Also add its relations to the elements already in the view. */
  relations: boolean
  /** Where it was dropped, in diagram coordinates; laid out with the rest without it. */
  at?: UmlPoint
  /**
   * Where a frame sits on the drawing: positions inside a boundary are relative to its corner, so
   * an element that goes into its parent's boundary still lands where it was dropped.
   */
  origin?: FrameOrigin
}

/** The position to store for an element dropped at `at`: relative to its boundary when it has one. */
function dropPlace(element: C4Element, { at, origin }: AddModelOptions): UmlPoint | null {
  if (!at) return null
  const corner = element.boundary ? (origin?.(element.boundary) ?? null) : null
  return {
    x: at.x - DROP_OFFSET.x - (corner?.x ?? 0),
    y: at.y - DROP_OFFSET.y - (corner?.y ?? 0),
  }
}

/**
 * A C4 view with one model element added (where it was dropped, when `at` is given) and, with
 * `relations`, its relations to the elements already there; null when the view already uses its
 * id.
 */
function addModelElement(
  diagram: C4Diagram,
  element: DiagramModelElement,
  options: AddModelOptions,
): { diagram: C4Diagram; added: DiagramModelAddition } | null {
  if (takenIds(diagram).has(element.id)) return null
  const relations = options.relations ? relationsToView(diagram, element, options.elements) : []
  const drawn = toC4Element(diagram, element)
  const at = dropPlace(drawn, options)
  const place = at ? { [element.id]: at } : null
  const next: C4Diagram = {
    ...diagram,
    elements: [...diagram.elements, drawn],
    relations: [...diagram.relations, ...relations],
    ...(place ? { layout: { ...diagram.layout, ...place } } : {}),
  }
  return { diagram: next, added: { element: element.id, relations } }
}

/** The props of the diagram editor that link its drawing to the app's model. */
interface DiagramModelProps {
  /** Ids of the elements linked to the app's model: each has a mark on the drawing. */
  linked?: readonly string[]
  onSheetOpen?: (id: string) => void
  onElementOpen?: (id: string) => void
  onRemoveFromView?: (id: string) => void
  modelElements?: readonly DiagramModelElement[]
  onModelElementAdd?: (added: DiagramModelAddition) => void
}

/** How the palette and a drop add an element: with its relations or not, and where. */
interface AddRequest {
  relations: boolean
  at?: UmlPoint
  origin?: FrameOrigin
}

/** The editor's commands that take elements out of the text, wrapped to tell the app. */
interface ModelRemovals {
  remove: (what?: UmlSelection) => void
  cut: () => void
}

/** What the drawing gets: the app's ids and callbacks, and the editor's own handlers. */
interface ModelWiring {
  linked?: readonly string[]
  onSheetOpen?: (id: string) => void
  onElementOpen?: (id: string) => void
  /** Removes the element from the text, then tells the app. */
  onRemoveFromView?: (id: string) => void
  /** The palette's list; no palette without it. */
  elements?: readonly DiagramModelElement[]
  /** Adds a model element to the view, then tells the app. */
  onAdd?: (id: string, request: AddRequest) => void
  /**
   * With `onRemoveFromView`: Delete, Cut and the menu's Delete, which then call it for every
   * linked element they take out of the view.
   */
  removals?: ModelRemovals
}

/** The parts of the editor's commands the model needs (useDiagramEditing's). */
interface ModelEditing {
  selection: UmlSelection
  canCopy: boolean
  /** Writes `next` as the text, keeps the change for Undo, selects `select`, says `message`. */
  apply: (next: UmlSpec, message: string, select: UmlSelection) => void
  remove: (what?: UmlSelection) => void
  cut: () => void
  /** Says `message` on the status line. */
  say: (message: string) => void
}

const NOTHING: UmlSelection = { elements: [], relations: [] }

/** An element's name in a C4 view, for the status line. */
function nameIn(diagram: UmlSpec, id: string): string {
  if (diagram.kind === 'c4') return diagram.elements.find((e) => e.id === id)?.label ?? id
  if (diagram.kind === 'sequence') return diagram.participants.find((p) => p.id === id)?.label ?? id
  return id
}

/**
 * The linked ids that removing `what` takes out of the view, in `linked`'s order. What a removed
 * boundary held stays in the view (it moves up a level), so it isn't counted.
 */
function linkedRemoved(
  diagram: UmlSpec,
  what: UmlSelection,
  linked: readonly string[] | undefined,
): string[] {
  if (!linked?.length || !canDelete(diagram, what)) return []
  const before = takenIds(diagram)
  const after = takenIds(deleteItems(diagram, what))
  return linked.filter((id) => before.has(id) && !after.has(id))
}

/** Delete and Cut that also tell the app about each linked element they take out of the view. */
function removalsTelling(
  diagram: UmlSpec | null,
  editing: ModelEditing,
  props: DiagramModelProps,
): ModelRemovals | undefined {
  const { linked, onRemoveFromView } = props
  if (!onRemoveFromView) return undefined
  const telling = (what: UmlSelection, run: () => void) => {
    const gone = diagram ? linkedRemoved(diagram, what, linked) : []
    run()
    for (const id of gone) onRemoveFromView(id)
  }
  return {
    remove: (what = editing.selection) => {
      telling(what, () => {
        editing.remove(what)
      })
    },
    cut: () => {
      // Cut removes nothing when there's nothing it can copy.
      const what = editing.canCopy ? editing.selection : NOTHING
      telling(what, editing.cut)
    },
  }
}

/**
 * The editor's side of the model: Remove from view and the palette's additions are changes to the
 * text (one undo step each, said on the status line) and then a callback, so the app can update
 * its model; the text stays the source of truth.
 */
function modelWiring(
  input: { diagram: UmlSpec | null; editing: ModelEditing; t: Messages['diagramEditor']['model'] },
  props: DiagramModelProps,
): ModelWiring {
  const { diagram, editing, t } = input
  const { linked, onSheetOpen, onElementOpen, onRemoveFromView, modelElements, onModelElementAdd } =
    props
  const remove = (id: string) => {
    if (!diagram) return
    const only = { elements: [id], relations: [] }
    editing.apply(deleteItems(diagram, only), t.removed(nameIn(diagram, id)), NOTHING)
    onRemoveFromView?.(id)
  }
  const add = (id: string, request: AddRequest) => {
    const element = modelElements?.find((e) => e.id === id)
    if (!element || diagram?.kind !== 'c4') {
      editing.say(t.cannotAdd)
      return
    }
    const result = addModelElement(diagram, element, { ...request, elements: modelElements ?? [] })
    if (!result) {
      editing.say(t.alreadyInView(element.label))
      return
    }
    const message = t.added(element.label, result.added.relations.length)
    editing.apply(result.diagram, message, { elements: [id], relations: [] })
    onModelElementAdd?.(result.added)
  }
  const removals = removalsTelling(diagram, editing, props)
  return {
    ...(linked ? { linked } : {}),
    ...(onSheetOpen ? { onSheetOpen } : {}),
    ...(onElementOpen ? { onElementOpen } : {}),
    ...(onRemoveFromView ? { onRemoveFromView: remove } : {}),
    ...(modelElements ? { elements: modelElements, onAdd: add } : {}),
    ...(removals ? { removals } : {}),
  }
}

/**
 * The UmlDiagram props for the app's model: the marks, Open sheet and the double click always;
 * Remove from view and drops from the palette only while the text can be changed.
 */
function modelDrawing(
  model: ModelWiring | undefined,
  { locked, relations }: { locked: boolean; relations: boolean },
) {
  if (!model) return {}
  const { linked, onSheetOpen, onElementOpen, onRemoveFromView, onAdd } = model
  const editing = locked
    ? {}
    : {
        ...(onRemoveFromView ? { onRemoveFromView } : {}),
        ...(onAdd
          ? {
              onModelElementDrop: (id: string, at: UmlPoint, origin: FrameOrigin) => {
                onAdd(id, { relations, at, origin })
              },
            }
          : {}),
      }
  return {
    ...(linked ? { linked } : {}),
    ...(onSheetOpen ? { onSheetOpen } : {}),
    ...(onElementOpen ? { onElementOpen } : {}),
    ...editing,
  }
}

export {
  addModelElement,
  type AddModelOptions,
  type DiagramModelAddition,
  type DiagramModelElement,
  type DiagramModelProps,
  type DiagramModelRelation,
  filterModelElements,
  type FrameOrigin,
  idsInView,
  linkedRemoved,
  modelDrawing,
  type ModelEditing,
  type ModelFilter,
  modelKinds,
  type ModelWiring,
  modelWiring,
  relationsToView,
}
