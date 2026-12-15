// The view operations of a proposed change (`add_to_view`, `remove_from_view`): whether a view can
// take one (its kind, its C4 level, the container a component view is about) and the view after
// it. Which level each kind of element belongs in is one table, `MODEL_VIEW_FIT`. Whether the
// view's architecture is linked to the model is the API's question, not this one's.
import type { C4Diagram, C4Element, C4Level, UmlSpec } from './uml.ts'
import type { ArchitectureModel, ModelElement, ModelElementKind } from './uml-model.ts'
import {
  type ModelChangeProblem,
  type ModelViewChange,
  missingElementMessage,
} from './uml-model-change.ts'
import { ModelRemoveError, removeElementFromView } from './uml-model-remove.ts'
import { linkedKeys } from './uml-model-views.ts'

/** Where an element of one kind is drawn. */
interface ModelViewFit {
  /** The C4 levels of the views it is added to. */
  readonly levels: readonly C4Level[]
  /** Whether the view must draw the element's parent (when it has one) as a boundary. */
  readonly inParent: boolean
}

type ModelViewFitTable = Readonly<Record<ModelElementKind, ModelViewFit>>

/**
 * Which views an `add_to_view` puts each kind in: a person or a system in a context view, a
 * container in a container view, a component in a component view of its container (never in a
 * container view). Changing where a kind goes is changing this table.
 */
const MODEL_VIEW_FIT = {
  person: { levels: ['context'], inParent: false },
  system: { levels: ['context'], inParent: false },
  container: { levels: ['container'], inParent: false },
  component: { levels: ['component'], inParent: true },
} as const satisfies ModelViewFitTable

const LEVEL_NAMES: Readonly<Record<C4Level, string>> = {
  context: 'a context view',
  container: 'a container view',
  component: 'a component view',
}

/** The box or boundary of that id the view draws as another kind than the element's. */
function drawnAsOtherKind(view: C4Diagram, element: ModelElement): boolean {
  return (
    view.elements.some((e) => e.id === element.key && e.kind !== element.kind) ||
    (view.boundaries ?? []).some((b) => b.id === element.key && b.kind !== element.kind)
  )
}

/** Whether the view draws `parent` as a boundary of its kind, for a child to sit in. */
function drawsAsBoundary(view: C4Diagram, parent: ModelElement | undefined): boolean {
  return (view.boundaries ?? []).some((b) => b.id === parent?.key && b.kind === parent?.kind)
}

function addProblem(
  view: UmlSpec,
  change: ModelViewChange,
  element: ModelElement,
  model: ArchitectureModel,
  fit: ModelViewFitTable,
): Omit<ModelChangeProblem, 'key' | 'viewId'> | null {
  const { key, viewId } = change
  if (view.kind !== 'c4')
    return {
      code: 'view_kind',
      message: `View ${viewId} is not a C4 view: an element is added to a C4 view only (a sequence participant is drawn by the owner).`,
    }
  if (linkedKeys(view, model).has(key)) return null
  if (drawnAsOtherKind(view, element))
    return {
      code: 'view_box_kind',
      message: `View ${viewId} already draws a box ${key} that is not a ${element.kind}: the owner settles it in the view.`,
    }
  const rule = fit[element.kind]
  const parent = model.elements.find((e) => e.key === element.parentKey)
  if (!rule.levels.includes(view.level)) {
    const where = rule.levels.map((level) => LEVEL_NAMES[level]).join(' or ')
    const ofParent = rule.inParent && parent ? ` of its ${parent.kind}` : ''
    const draws = rule.inParent && parent ? ` that draws ${parent.key}` : ''
    return {
      code: 'view_level',
      message: `View ${viewId} is ${LEVEL_NAMES[view.level]}: a ${element.kind} belongs in ${where}${ofParent}. Add ${key} to ${where}${draws}.`,
    }
  }
  if (rule.inParent && parent && !drawsAsBoundary(view, parent))
    return parentProblem(viewId, key, parent, view.level)
  return null
}

function parentProblem(
  viewId: number,
  key: string,
  parent: ModelElement,
  level: C4Level,
): Omit<ModelChangeProblem, 'key' | 'viewId'> {
  return {
    code: 'view_parent',
    message: `View ${viewId} does not draw ${parent.key}, the ${parent.kind} of ${key}: add it to ${LEVEL_NAMES[level]} of ${parent.key}.`,
  }
}

/**
 * Whether `view` still draws, as a boundary, the parent an `add_to_view` needs its element in (for
 * a kind whose fit is `inParent`): `checkChangeSet` asks it of the view the whole batch leaves,
 * since a later `remove_from_view` of the parent takes the boundary out from around it.
 */
function viewParentProblem(
  view: UmlSpec,
  change: ModelViewChange,
  model: ArchitectureModel,
  fit: ModelViewFitTable = MODEL_VIEW_FIT,
): ModelChangeProblem | null {
  if (change.op !== 'add_to_view' || view.kind !== 'c4') return null
  const element = model.elements.find((e) => e.key === change.key)
  if (!element || !fit[element.kind].inParent) return null
  const parent = model.elements.find((e) => e.key === element.parentKey)
  if (!parent || drawsAsBoundary(view, parent)) return null
  return {
    ...parentProblem(change.viewId, change.key, parent, view.level),
    key: change.key,
    viewId: change.viewId,
  }
}

function removeProblem(
  view: UmlSpec,
  change: ModelViewChange,
  element: ModelElement,
): Omit<ModelChangeProblem, 'key' | 'viewId'> | null {
  const { key, viewId } = change
  if (view.kind !== 'c4' && view.kind !== 'sequence')
    return {
      code: 'view_kind',
      message: `View ${viewId} is neither a C4 view nor a sequence diagram: it shows no element of the model.`,
    }
  try {
    removeElementFromView(view, element)
    return null
  } catch (error) {
    if (!(error instanceof ModelRemoveError)) throw error
    return {
      code: 'participant_in_use',
      message: `View ${viewId}: a step of the sequence still names ${key}; only the owner can change the scenario.`,
    }
  }
}

/**
 * Why `view` cannot take the view operation, given the model as it is when the operation applies
 * (after the changes of the batch before it), or `null`. An `add_to_view` adds to a C4 view only,
 * at a level `fit` allows for the element's kind and, for a kind whose fit is `inParent`, to a
 * view that draws the element's parent as a boundary; a view that already links the element takes
 * it (a no-op), one that draws a box of that id as another kind does not. A `remove_from_view`
 * removes from a C4 view or a sequence diagram, unless a step of the sequence names the
 * participant. The problem carries no `index`: the batch's check adds it.
 */
function viewChangeProblem(
  view: UmlSpec,
  change: ModelViewChange,
  model: ArchitectureModel,
  fit: ModelViewFitTable = MODEL_VIEW_FIT,
): ModelChangeProblem | null {
  const at = { key: change.key, viewId: change.viewId }
  const element = model.elements.find((e) => e.key === change.key)
  if (!element)
    return { code: 'element_missing', message: missingElementMessage(change.key), ...at }
  const problem =
    change.op === 'add_to_view'
      ? addProblem(view, change, element, model, fit)
      : removeProblem(view, change, element)
  return problem ? { ...problem, ...at } : null
}

/** The box an element of the model is drawn as, with the model's shared attributes. */
function modelBox(element: ModelElement, boundary: string | undefined): C4Element {
  return {
    id: element.key,
    kind: element.kind,
    label: element.label,
    ...(element.description ? { description: element.description } : {}),
    ...(element.technology ? { technology: element.technology } : {}),
    ...(element.external ? { external: true } : {}),
    ...(element.shape ? { shape: element.shape } : {}),
    ...(boundary !== undefined ? { boundary } : {}),
  }
}

/**
 * The view after the operation, for the preview and the API's write (which then places a new box
 * with `keepLayout`). An `add_to_view` appends the element as a C4 box with the model's attributes,
 * in its parent's boundary when the view draws the parent as one; a `remove_from_view` is
 * `removeElementFromView` (and throws its `ModelRemoveError` when a step names the participant).
 * The view comes back unchanged (the same object) when the element is not in the model, when it is
 * already linked, and for a view that is not C4; otherwise as a copy, the input never mutated.
 * Check the operation with `viewChangeProblem` first.
 */
function applyViewChange(
  view: UmlSpec,
  change: ModelViewChange,
  model: ArchitectureModel,
): UmlSpec {
  const element = model.elements.find((e) => e.key === change.key)
  if (!element) return view
  if (change.op === 'remove_from_view') return removeElementFromView(view, element)
  if (view.kind !== 'c4' || linkedKeys(view, model).has(element.key)) return view
  const parent = model.elements.find((e) => e.key === element.parentKey)
  const copy = structuredClone(view)
  const boundary = drawsAsBoundary(copy, parent) ? parent?.key : undefined
  return { ...copy, elements: [...copy.elements, modelBox(element, boundary)] }
}

export {
  applyViewChange,
  MODEL_VIEW_FIT,
  type ModelViewFit,
  type ModelViewFitTable,
  viewChangeProblem,
  viewParentProblem,
}
