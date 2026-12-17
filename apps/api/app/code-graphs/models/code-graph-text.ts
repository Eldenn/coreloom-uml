import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'
import type { CodeTextKind, CodeTextOrigin } from '#app/code-graphs/constants/code-graph-texts'

/**
 * A name and a sentence for one business module or one process of a project's code graph, keyed
 * by its code key (it outlives every map), with the structure it was written from.
 */
export default class CodeGraphText extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare projectId: number

  @column()
  declare userId: number

  @column()
  declare codeKey: string

  @column()
  declare kind: CodeTextKind

  @column()
  declare name: string

  @column()
  declare sentence: string

  @column()
  declare origin: CodeTextOrigin

  /** `structureFingerprint` of what it was written from: it is stale once the graph's differs. */
  @column()
  declare fingerprint: string

  /** The provider kind and model that wrote it (null once the owner wrote it); never a credential. */
  @column()
  declare providerKind: string | null

  @column()
  declare providerModel: string | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
