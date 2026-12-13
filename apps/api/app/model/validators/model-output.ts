import type {
  ModelElementKind,
  ModelElementShape,
  ModelElementStatus,
  ModelLink,
  ModelRelationInteraction,
} from '@coreloom-uml/uml'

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

/** Shape returned by `GET /projects/:id/model`: the whole model, not paginated. */
export type ModelOutput = {
  elements: ModelElementOutput[]
  relations: ModelRelationOutput[]
}
