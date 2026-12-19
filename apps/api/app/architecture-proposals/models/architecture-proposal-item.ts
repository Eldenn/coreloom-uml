import { BaseModel, column } from '@adonisjs/lucid/orm'
import type {
  ModelChange,
  ModelChangeOp,
  ModelChangeProblem,
  ModelElement as ModelElementSpec,
  ModelProblem,
  ModelRelation as ModelRelationSpec,
} from '@coreloom-uml/uml'
import type { DateTime } from 'luxon'
import type {
  ProposalItemFailure,
  ProposalItemStatus,
} from '#app/architecture-proposals/constants/proposal'

const json = { prepare: (value: unknown) => JSON.stringify(value) }
const nullableJson = {
  prepare: (value: unknown) =>
    value === null || value === undefined ? null : JSON.stringify(value),
}
const bigint = {
  consume: (value: string | number | null) => (value === null ? null : Number(value)),
}

/** A view an accepted operation wrote, and the version its write gave the view. */
export type WrittenView = { diagramId: number; version: number }

/** What an operation's target was when the proposal was stored, for the before → after. */
export type ProposalItemBefore = ModelElementSpec | ModelRelationSpec

/** A problem stored with a failed operation: the model's, the batch's or the view's. */
export type ProposalItemProblem =
  | ModelProblem
  | ModelChangeProblem
  | { code: string; message: string }

/** The free texts of an operation, as its source sent them. */
export type ProposalItemTexts = { label?: string; description?: string; technology?: string }

/**
 * One operation of a proposal. `change` is the operation as sent (its free texts edited by the
 * owner, never its structure); `key_refs` names, for each key it sent that was an element then,
 * that element's id.
 */
export default class ArchitectureProposalItem extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare architectureProposalId: number

  @column()
  declare projectId: number

  /** The position of the operation in the batch as sent, from 0. */
  @column()
  declare position: number

  @column()
  declare op: ModelChangeOp

  @column(json)
  declare change: ModelChange

  /**
   * The free texts of `change` as the source sent them, kept apart from the owner's edits: "Draft
   * the texts" writes only a text still as sent, or empty, and records what it writes here (a
   * drafted text is the source's); an owner's edit removes its field. Null for the operations
   * stored before it was kept: only their empty texts are drafted.
   */
  @column(nullableJson)
  declare sentTexts: ProposalItemTexts | null

  /**
   * sha256 (hex) of `changeFingerprint`, existing elements named by id: at the sending, and again
   * when the owner refuses it (`recordRefusal`), as the model names its elements then.
   */
  @column()
  declare fingerprintHash: string

  @column(json)
  declare keyRefs: Record<string, number>

  /**
   * The element it targets, or the one its accepted `create_element` made (or found already in
   * the model). A target the same proposal creates is set when that creation is accepted.
   */
  @column()
  declare elementId: number | null

  /**
   * The relation it targets, or the one its accepted `create_relation` made (or found already in
   * the model). A target the same proposal creates is set when that creation is accepted.
   */
  @column()
  declare relationId: number | null

  @column()
  declare diagramId: number | null

  /**
   * The target element's revision, or the view's version, at the sending; for an element the same
   * proposal creates, its revision when that creation was accepted.
   */
  @column(bigint)
  declare base: number | null

  @column(nullableJson)
  declare before: ProposalItemBefore | null

  /** The ids of the items of the same proposal it needs accepted first. */
  @column(json)
  declare dependsOn: number[]

  /** The views its accept wrote, each with the version that write gave it. */
  @column(json)
  declare writtenViews: WrittenView[]

  @column()
  declare status: ProposalItemStatus

  @column()
  declare failure: ProposalItemFailure | null

  @column(nullableJson)
  declare problems: ProposalItemProblem[] | null

  /** Refused by the owner itself (not with what it needed): "Propose again" applies to it. */
  @column()
  declare blocksResend: boolean

  @column.dateTime()
  declare decidedAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
