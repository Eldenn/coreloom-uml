// What the "Bring existing views in" panel reads of the adoption analysis: which items are left
// to settle, what blocks an architecture's link, which actions a collision offers in each view
// that draws it, a free id to rename to, and a link problem's words. Pure. A collision is always
// the owner's to settle: nothing here picks a reading for them.
import {
  MODEL_PROBLEM_CODES,
  type ModelElementKind,
  type ModelProblemCode,
} from '@coreloom-uml/uml'

import { suggestKey } from '@/model/model-form'

/** A view of an unlinked architecture where something of the analysis is drawn. */
export interface AdoptionView {
  architectureId: number
  architectureTitle: string
  diagramId: number
  title: string
}

export interface AdoptionVariantRead {
  kind: ModelElementKind
  label: string
  inModel: boolean
  views: readonly AdoptionView[]
}

export interface AdoptionCollisionRead {
  key: string
  variants: readonly AdoptionVariantRead[]
}

/** What the panel counts of an analysis. */
export interface AdoptionRead {
  elements: readonly { key: string; inModel: boolean }[]
  collisions: readonly AdoptionCollisionRead[]
  invalidIds: readonly { id: string }[]
  architectures: readonly { id: number; collisions: readonly string[] }[]
}

/** The panel shows while the project has an architecture not linked to its model yet. */
export function adoptionPending(adoption: Pick<AdoptionRead, 'architectures'>): boolean {
  return adoption.architectures.length > 0
}

/** What is left for the owner: elements to create, ids drawn two ways, ids that can't be keys. */
export function itemsLeft(adoption: AdoptionRead): number {
  const toCreate = adoption.elements.filter((element) => !element.inModel).length
  return toCreate + adoption.collisions.length + adoption.invalidIds.length
}

/** The keys that block an architecture's link, once each, in order. */
export function linkBlockers(architecture: { collisions: readonly string[] }): string[] {
  return [...new Set(architecture.collisions)].sort()
}

/** Which item an adoption body is about (the action, the id, the view): its buttons show busy. */
export function itemId(body: {
  action: string
  key: string
  diagramId?: number | string | null
}): string {
  return `${body.action}:${body.key}:${body.diagramId == null ? '' : String(body.diagramId)}`
}

export type CollisionAction = 'create' | 'link' | 'rename'

/** One view drawing one reading of a colliding id, and what the owner may do there. */
export interface CollisionChoice {
  key: string
  variant: AdoptionVariantRead
  view: AdoptionView
  actions: CollisionAction[]
}

/**
 * Each view that draws a reading other than the model's, with its actions: against the model's
 * element, link the view (only when it draws the model's kind: a link takes the model's label)
 * or rename the id there; with no element in the model yet, create the element from that view or
 * rename the id there. The model's own reading offers nothing: it is the model already.
 */
export function collisionChoices(collision: AdoptionCollisionRead): CollisionChoice[] {
  const modelVariant = collision.variants.find((variant) => variant.inModel)
  return collision.variants.flatMap((variant) => {
    if (variant.inModel) return []
    const actions: CollisionAction[] = modelVariant
      ? [...(variant.kind === modelVariant.kind ? (['link'] as const) : []), 'rename']
      : ['create', 'rename']
    return variant.views.map((view) => ({ key: collision.key, variant, view, actions }))
  })
}

/** A model key, free among `taken`, to rename `id` to: from the id, or from the label drawn. */
export function renameSuggestion(id: string, label: string, taken: readonly string[]): string {
  return suggestKey(id, [...taken, id]) || suggestKey(label, taken)
}

/** A problem of an architecture's link, as the API answers it. */
export interface LinkProblem {
  code: string
  message: string
  diagramId?: number
}

const isProblemCode = (code: string): code is ModelProblemCode =>
  (MODEL_PROBLEM_CODES as readonly string[]).includes(code)

/** A link problem in the owner's words: the model's problems translated, the API's otherwise. */
export function linkProblemText(
  problem: LinkProblem,
  t: { problems: Record<ModelProblemCode, string>; unreadableView: string },
): string {
  if (problem.code === 'unreadable_view') return t.unreadableView
  return isProblemCode(problem.code) ? t.problems[problem.code] : problem.message
}
