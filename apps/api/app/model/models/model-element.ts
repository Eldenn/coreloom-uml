import { BaseModel, column } from '@adonisjs/lucid/orm'
import type {
  ModelElementKind,
  ModelElementShape,
  ModelElementStatus,
  ModelLink,
} from '@coreloom-uml/uml'
import type { DateTime } from 'luxon'

const json = { prepare: (value: unknown) => JSON.stringify(value) }

/**
 * An element of a project's architecture model (a person, a system, a container, a component),
 * owned by the project's owner. Written only through `app/model/services/model-writes.ts`.
 */
export default class ModelElement extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare projectId: number

  @column()
  declare userId: number

  /** Unique in the project, case-sensitive: the element's id in the project's views. */
  @column()
  declare key: string

  @column()
  declare kind: ModelElementKind

  /** The system of a container, the container of a component. */
  @column()
  declare parentId: number | null

  @column()
  declare label: string

  @column()
  declare description: string | null

  @column()
  declare technology: string | null

  @column()
  declare external: boolean

  @column()
  declare shape: ModelElementShape | null

  @column()
  declare status: ModelElementStatus

  /** The team responsible, as free text. */
  @column()
  declare owner: string | null

  @column(json)
  declare tags: string[]

  @column(json)
  declare links: ModelLink[]

  /**
   * The value of `model_revision_seq` taken by the last write of this element: grows across the
   * instance, so the elements changed after a revision are those above it. Postgres returns a
   * `bigint` as a string; the sequence stays far below `Number.MAX_SAFE_INTEGER`.
   */
  @column({ consume: (value: string | number) => Number(value) })
  declare revision: number

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
