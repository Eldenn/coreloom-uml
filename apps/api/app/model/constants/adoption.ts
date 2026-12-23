/** What one adoption item does (`POST /projects/:id/model/adoption/items`). */
export const AdoptionAction = {
  /** Create the element a box proposes (from one view when its id is drawn as several things). */
  Create: 'create',
  /** Link a box to the model's element of its key (in one view: take the model's label). */
  Link: 'link',
  /** Rename an id in one view of an unlinked architecture, before anything links. */
  Rename: 'rename',
} as const
export type AdoptionAction = (typeof AdoptionAction)[keyof typeof AdoptionAction]
export const ADOPTION_ACTIONS = Object.values(AdoptionAction)

/** `error.code` of a refused adoption item or architecture link. */
export const AdoptionErrorCode = {
  /** A field the action needs is missing (`diagramId`, `to`). */
  MissingField: 'missing_field',
  /** No unlinked view of the project proposes the key as a new element. */
  NotProposed: 'not_proposed',
  /** The id is drawn as different things: the item must name the view to take it from. */
  ChooseView: 'choose_view',
  /** The frame the box is drawn in is not an element of the model yet: create it first. */
  ParentFirst: 'parent_first',
  /** The view draws no box (or participant) with that id. */
  NotDrawn: 'not_drawn',
  /** The model has no element of that key. */
  NotInModel: 'not_in_model',
  /** The view draws the key as another kind than the model's element: rename it instead. */
  KindMismatch: 'kind_mismatch',
  /** The view is not one of an unlinked architecture of the project (any more). */
  ViewNotFound: 'view_not_found',
  /** The new id is not a model key. */
  InvalidKey: 'invalid_key',
  /** The view already uses the new id for another box. */
  KeyInUse: 'key_in_use',
  /** The architecture is outside any project. */
  NotInProject: 'not_in_project',
  /** The architecture still draws an id as different things. */
  Collisions: 'collisions',
} as const
export type AdoptionErrorCode = (typeof AdoptionErrorCode)[keyof typeof AdoptionErrorCode]

/** Bounds of an adoption item: a view's id is any text (plan D6), so it gets a bound of its own. */
export const ADOPTION_LIMITS = { idLength: 500 } as const
