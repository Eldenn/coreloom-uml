import type {
  ModelElementKind,
  ModelElementShape,
  ModelElementStatus,
  ModelLink,
  ModelRelationInteraction,
} from '@coreloom-uml/uml'
import type { ModelKeyChangeErrorCode } from '#app/model/constants/model'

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
