// What the "Bring existing views in" panel reads of the adoption analysis: which items are left
// to settle, what blocks an architecture's link and what that link does, which actions a
// collision offers in each view that draws it, a free id to rename to, a link problem's words and
// a refusal's code. Pure. A collision is always the owner's to settle: nothing here picks a
// reading for them.
import type { registry } from '@coreloom-uml/api/registry'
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

/**
 * What is left for the owner: ids drawn two ways and ids that can't be keys. The elements to
 * create are not counted: the link of their architecture creates them by itself.
 */
export function itemsLeft(adoption: AdoptionRead): number {
  return adoption.collisions.length + adoption.invalidIds.length
}

/**
 * Why an element to create can't be created from the panel yet: the frame it is drawn in is not
 * an element of the model (the API would refuse it, `parent_first`). Null when it can be.
 */
export function missingParent(
  element: { parentKey?: string | null },
  modelKeys: readonly string[],
): string | null {
  const parent = element.parentKey
  return parent && !modelKeys.includes(parent) ? parent : null
}

const drawnIn =
  (architectureId: number) =>
  (item: { views: readonly AdoptionView[] }): boolean =>
    item.views.some((view) => view.architectureId === architectureId)

/**
 * What the link of one architecture does, read from the analysis for that architecture only: the
 * elements it creates, the attributes drawn more than one way (where the model's value wins), and
 * its views that do not read (linked, but unindexed until saved again). A difference keeps the
 * model's value and those this architecture draws, each with this architecture's views only, and
 * is left out when fewer than two values remain.
 */
export function linkPreview<
  E extends { inModel: boolean; views: readonly AdoptionView[] },
  D extends { values: readonly { inModel: boolean; views: readonly AdoptionView[] }[] },
>(
  adoption: {
    elements: readonly E[]
    differences: readonly D[]
    unreadableViews: readonly AdoptionView[]
  },
  architectureId: number,
): { toCreate: E[]; differences: D[]; unreadable: AdoptionView[] } {
  const inArchitecture = drawnIn(architectureId)
  const here = (view: AdoptionView) => view.architectureId === architectureId
  return {
    toCreate: adoption.elements.filter((element) => !element.inModel && inArchitecture(element)),
    differences: adoption.differences
      .map((difference) => ({
        ...difference,
        values: difference.values
          .filter((value) => value.inModel || inArchitecture(value))
          .map((value) => ({ ...value, views: value.views.filter(here) })),
      }))
      .filter((difference) => difference.values.length > 1),
    unreadable: adoption.unreadableViews.filter(here),
  }
}

/** Every view the analysis names, by its id: the link's warnings name a view by its id only. */
export function viewsById(adoption: {
  elements: readonly { views: readonly AdoptionView[] }[]
  collisions: readonly AdoptionCollisionRead[]
  invalidIds: readonly { views: readonly AdoptionView[] }[]
  differences: readonly { values: readonly { views: readonly AdoptionView[] }[] }[]
  participants: readonly { views: readonly AdoptionView[] }[]
  unreadableViews: readonly AdoptionView[]
}): Map<number, AdoptionView> {
  const views = [
    ...adoption.elements.flatMap((element) => element.views),
    ...adoption.collisions.flatMap((collision) => collision.variants.flatMap((v) => v.views)),
    ...adoption.invalidIds.flatMap((invalid) => invalid.views),
    ...adoption.differences.flatMap((difference) => difference.values.flatMap((v) => v.views)),
    ...adoption.participants.flatMap((participant) => participant.views),
    ...adoption.unreadableViews,
  ]
  return new Map(views.map((view) => [view.diagramId, view]))
}

/**
 * A value of an attribute drawn more than one way, in words: `null` is no value, which for
 * `external` means "no" (a box is internal unless drawn external).
 */
export function differenceValueText(
  value: string | boolean | null,
  field: string,
  t: { noValue: string; yes: string; no: string },
): string {
  if (value === null) return field === 'external' ? t.no : t.noValue
  if (typeof value === 'boolean') return value ? t.yes : t.no
  return value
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
  /** The element it is about. */
  key?: string
  /** The relation it is about. */
  relation?: { fromKey: string; toKey: string }
  /** The view it is about (`unreadable_view`). */
  diagramId?: number
}

/** A link problem as the screen shows it: its words, what it is about, and the view if named. */
export interface LinkProblemText {
  text: string
  /** The element's key, or a relation's ends (`from → to`); null when it names neither. */
  subject: string | null
  /** The view it names, when the analysis read before the link knows it. */
  view: AdoptionView | null
}

const isProblemCode = (code: string): code is ModelProblemCode =>
  (MODEL_PROBLEM_CODES as readonly string[]).includes(code)

/**
 * A link problem in the owner's words (the model's problems translated, the API's otherwise),
 * with the element or relation it is about and its view, looked up in `views` (the analysis as
 * it read before the link: the link answers a view by its id only).
 */
export function linkProblemText(
  problem: LinkProblem,
  views: ReadonlyMap<number, AdoptionView>,
  t: { problems: Record<ModelProblemCode, string>; unreadableView: string },
): LinkProblemText {
  const text = isProblemCode(problem.code) ? t.problems[problem.code] : problem.message
  const subject =
    problem.key ??
    (problem.relation ? `${problem.relation.fromKey} → ${problem.relation.toKey}` : null)
  const view = problem.diagramId === undefined ? null : (views.get(problem.diagramId) ?? null)
  return { text: problem.code === 'unreadable_view' ? t.unreadableView : text, subject, view }
}

type AdoptionRoutes = (typeof registry)['routes']
type CodeOf<Body> = Body extends { error: { code: infer Code } } ? Code : never

/**
 * `error.code` of a refused adoption item or architecture link, read from the types of what the
 * two routes answer (`AdoptionErrorCode` in `apps/api/app/model/constants/adoption.ts`).
 */
export type AdoptionErrorCode = CodeOf<
  AdoptionRoutes[
    'model.adoption.items.store' | 'model.adoption.link']['types']['errorResponse']['response']
>

/** The same codes at run time: one added to the API and missing here fails the type check. */
const ADOPTION_ERROR_CODES = {
  missing_field: true,
  not_proposed: true,
  choose_view: true,
  parent_first: true,
  not_drawn: true,
  not_in_model: true,
  kind_mismatch: true,
  view_not_found: true,
  invalid_key: true,
  key_in_use: true,
  not_in_project: true,
  collisions: true,
} satisfies Record<AdoptionErrorCode, true>

const isAdoptionErrorCode = (code: unknown): code is AdoptionErrorCode =>
  typeof code === 'string' && Object.hasOwn(ADOPTION_ERROR_CODES, code)

/** The adoption code a refusal's body names (`{ error: { code } }`); null for any other body. */
export function adoptionErrorCode(body: unknown): AdoptionErrorCode | null {
  const code = (body as { error?: { code?: unknown } } | null | undefined)?.error?.code
  return isAdoptionErrorCode(code) ? code : null
}
