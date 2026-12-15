import type {
  AdoptionCollision,
  AdoptionDifference,
  AdoptionDifferenceValue,
  AdoptionElement,
  AdoptionInvalidId,
  AdoptionParticipant,
  AdoptionRelation,
  AdoptionVariant,
} from '@coreloom-uml/uml'
import type { ArchitectureLinkProblem } from '#app/model/services/model-adoption'
import type { ModelElementOutput, RewrittenViewOutput } from '#app/model/validators/model-output'

/** A view of an unlinked architecture where something of the analysis is drawn. */
export type AdoptionViewRefOutput = {
  architectureId: number
  architectureTitle: string
  diagramId: number
  title: string
}

type Viewed<T extends { views: unknown }> = Omit<T, 'views'> & { views: AdoptionViewRefOutput[] }

export type AdoptionElementOutput = Viewed<AdoptionElement>
export type AdoptionRelationOutput = Viewed<AdoptionRelation>
export type AdoptionVariantOutput = Viewed<AdoptionVariant>
export type AdoptionCollisionOutput = Omit<AdoptionCollision, 'variants'> & {
  variants: AdoptionVariantOutput[]
}
export type AdoptionInvalidIdOutput = Viewed<AdoptionInvalidId>
export type AdoptionParticipantOutput = Viewed<AdoptionParticipant>
export type AdoptionDifferenceValueOutput = Viewed<AdoptionDifferenceValue>
export type AdoptionDifferenceOutput = Omit<AdoptionDifference, 'values'> & {
  values: AdoptionDifferenceValueOutput[]
}

/** An unlinked architecture of the project: linkable once `collisions` (keys) is empty. */
export type AdoptionArchitectureOutput = {
  id: number
  title: string
  /** Its C4 and sequence views that hold content. */
  viewCount: number
  /**
   * The ids of the plan's collisions with a reading in one of its views: against the model, within
   * itself, or against another unlinked architecture (which that one lists too).
   */
  collisions: string[]
}

/**
 * Shape returned by `GET /projects/:id/model/adoption`: `adoptionPlan` (`packages/uml`) over the
 * project's model and every C4 and sequence view of its unlinked architectures, written nowhere.
 * `differences` block nothing (the model's value wins at the link); `architectures` says which
 * collisions block each one's link.
 */
export type AdoptionOutput = {
  elements: AdoptionElementOutput[]
  relations: AdoptionRelationOutput[]
  collisions: AdoptionCollisionOutput[]
  differences: AdoptionDifferenceOutput[]
  invalidIds: AdoptionInvalidIdOutput[]
  participants: AdoptionParticipantOutput[]
  unreadableViews: AdoptionViewRefOutput[]
  architectures: AdoptionArchitectureOutput[]
}

/**
 * Shape returned by `POST /projects/:id/model/adoption/items`: the element created or linked, the
 * view rewritten with its new version, and the analysis as it reads after the item.
 */
export type AdoptionItemOutput = {
  element: ModelElementOutput | null
  view: RewrittenViewOutput | null
  adoption: AdoptionOutput
}

/**
 * Shape returned by `POST /architectures/:id/model-link`: the write back's warnings, and each view
 * that no longer reads (`unreadable_view`: linked, but unindexed until saved again).
 */
export type ArchitectureLinkOutput = {
  architectureId: number
  modelLinked: true
  problems: ArchitectureLinkProblem[]
}
