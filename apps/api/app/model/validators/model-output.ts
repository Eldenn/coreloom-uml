import type {
  ModelElementKind,
  ModelElementShape,
  ModelElementStatus,
  ModelLink,
  ModelRelationInteraction,
} from '@coreloom-uml/uml'
import type { DiagramKind } from '#app/diagrams/constants/diagram'
import type { ModelCodeLinkMatch, ModelKeyChangeErrorCode } from '#app/model/constants/model'

/** JSON shape of an element of the model: its database `id` and its `key` both. */
export type ModelElementOutput = {
  id: number
  projectId: number
  key: string
  kind: ModelElementKind
  parentId: number | null
  label: string
  description: string | null
  technology: string | null
  external: boolean
  shape: ModelElementShape | null
  status: ModelElementStatus
  owner: string | null
  tags: string[]
  links: ModelLink[]
  /** Grows on every write of the element; see `modelRevision`. */
  revision: number
  createdAt: string
  updatedAt: string
}

/** JSON shape of a relation of the model; its ends are element ids. */
export type ModelRelationOutput = {
  id: number
  projectId: number
  fromId: number
  toId: number
  label: string
  technology: string | null
  interaction: ModelRelationInteraction | null
  createdAt: string
  updatedAt: string
}

/**
 * Shape returned by `GET /projects/:id/model`: the whole model, not paginated. `modelRevision` is
 * the highest `revision` of its elements (`null` for none): sent back with a save, it tells which
 * elements changed since the model was read. Relations have no revision yet.
 */
export type ModelOutput = {
  modelRevision: number | null
  elements: ModelElementOutput[]
  relations: ModelRelationOutput[]
}

/**
 * Shape returned by `PUT /projects/:id/model/elements/:elementId/key`: the element with its new
 * key, and every view rewritten with its new `version`.
 */
export type ModelKeyChangeOutput = {
  element: ModelElementOutput
  views: { id: number; version: number }[]
}

/** The body of the 409 of a key change: the view that already uses the new key, named. */
export type ModelKeyInUseOutput = {
  error: {
    code: typeof ModelKeyChangeErrorCode.KeyInUse
    message: string
    diagramId: number
  }
}

/** An element as another one's sheet names it. */
export type ModelElementRefOutput = {
  id: number
  key: string
  label: string
  kind: ModelElementKind
}

/** A relation of an element's sheet, with the element at its other end. */
export type ModelSheetRelationOutput = ModelRelationOutput & { other: ModelElementRefOutput }

/** A view of a linked architecture of the project. */
export type ModelViewRefOutput = {
  architectureId: number
  architectureTitle: string
  diagramId: number
  title: string
  kind: DiagramKind
}

/**
 * Shape returned by `GET /projects/:id/model/elements/:elementId`: the element's sheet. Its
 * relations, parent and children are whole (bounded by `MODEL_LIMITS`); `appearances` are the
 * views that draw it, from `model_view_elements`, at most `MODEL_SHEET_LIMITS.appearances` of
 * `appearanceCount`.
 */
export type ModelElementSheetOutput = {
  element: ModelElementOutput
  parent: ModelElementRefOutput | null
  children: ModelElementRefOutput[]
  outgoing: ModelSheetRelationOutput[]
  incoming: ModelSheetRelationOutput[]
  appearances: ModelViewRefOutput[]
  appearanceCount: number
}

/** A view an operation rewrites, with the version it is at before. */
export type ModelImpactViewOutput = ModelViewRefOutput & { version: number }

/**
 * Shape returned by `GET /projects/:id/model/elements/:elementId/impact`. `deletion`: the views
 * the element is removed from (`removable: false` when the deletion would be refused there: 409
 * when a step of that sequence still names it, 422 when the rewritten view would fail the schema),
 * its relations, the children that lose their parent and its code links, all deleted with it.
 * `keyChange`: the views a new key is written into.
 */
export type ModelElementImpactOutput = {
  element: ModelElementRefOutput
  deletion: {
    views: (ModelImpactViewOutput & { removable: boolean })[]
    relations: ModelSheetRelationOutput[]
    children: ModelElementRefOutput[]
    codeLinks: { id: number; codeKeyPattern: string; match: ModelCodeLinkMatch }[]
  }
  keyChange: { views: ModelImpactViewOutput[] }
}

/**
 * Shape returned by `GET /projects/:id/model/relations/:relationId/impact`: the views that draw
 * the relation, which its deletion removes it from and a new label relabels it in.
 */
export type ModelRelationImpactOutput = {
  relation: ModelRelationOutput
  views: ModelImpactViewOutput[]
}

/** A view a write of the model rewrote, with its new version. */
export type RewrittenViewOutput = { id: number; version: number }

/** Shape returned by `DELETE …/elements/:elementId` and `DELETE …/relations/:relationId`. */
export type ModelDeletionOutput = { views: RewrittenViewOutput[] }

/** Shape returned by `PATCH …/relations/:relationId`: the views relabelled with it. */
export type ModelRelationUpdateOutput = {
  relation: ModelRelationOutput
  views: RewrittenViewOutput[]
}
