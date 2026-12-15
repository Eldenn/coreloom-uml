import { BaseModel, column, hasMany, manyToMany } from '@adonisjs/lucid/orm'
import type { HasMany, ManyToMany } from '@adonisjs/lucid/types/relations'
import type { DateTime } from 'luxon'
import type {
  DecisionOption,
  DecisionOrigin,
  DecisionStatus,
} from '#app/decisions/constants/decision'
import DecisionPart from '#app/decisions/models/decision-part'
import Diagram from '#app/diagrams/models/diagram'
import ModelElement from '#app/model/models/model-element'
import Requirement from '#app/requirements/models/requirement'

/**
 * An architecture decision of a project: the options weighed and the one chosen, the
 * requirements it serves and the diagrams it shapes.
 */
export default class Decision extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare projectId: number

  @column()
  declare userId: number

  @column()
  declare title: string

  @column()
  declare context: string | null

  @column({ prepare: (value: DecisionOption[]) => JSON.stringify(value) })
  declare options: DecisionOption[]

  /** The name of the option chosen, one of `options`; null while nothing is decided. */
  @column()
  declare chosen: string | null

  @column()
  declare consequences: string | null

  @column()
  declare status: DecisionStatus

  /** The decision of the same project that replaced this one. */
  @column()
  declare supersededById: number | null

  /** Who recorded it: a coding agent's waits for the owner's review while it is `proposed`. */
  @column()
  declare origin: DecisionOrigin

  /** For a coding agent's proposal: the decision it says no longer holds. A reference only. */
  @column()
  declare supersedesId: number | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @manyToMany(() => Requirement, { pivotTable: 'decision_requirements' })
  declare requirements: ManyToMany<typeof Requirement>

  @manyToMany(() => Diagram, { pivotTable: 'decision_diagrams' })
  declare diagrams: ManyToMany<typeof Diagram>

  /** The parts of views it names, each by its view and the line that names it there. */
  @hasMany(() => DecisionPart)
  declare parts: HasMany<typeof DecisionPart>

  /** The elements of the project's architecture model it names: the link survives a rename. */
  @manyToMany(() => ModelElement, {
    pivotTable: 'decision_elements',
    pivotRelatedForeignKey: 'element_id',
  })
  declare elements: ManyToMany<typeof ModelElement>
}
