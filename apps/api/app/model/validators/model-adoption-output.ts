import type {
  AdoptionCollision,
  AdoptionElement,
  AdoptionInvalidId,
  AdoptionParticipant,
  AdoptionRelation,
  AdoptionVariant,
  ModelProblem,
} from '@coreloom-uml/uml'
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

/** An unlinked architecture of the project: linkable once `collisions` (keys) is empty. */
export type AdoptionArchitectureOutput = {
  id: number
  title: string
  /** Its C4 and sequence views that hold content. */
  viewCount: number
  /** The ids it draws as different things, within itself or against the model. */
  collisions: string[]
}

/**
 * Shape returned by `GET /projects/:id/model/adoption`: `adoptionPlan` (`packages/uml`) over the
 * project's model and every C4 and sequence view of its unlinked architectures, written nowhere.
 * The plan's collisions span the architectures (one met only between two of them shows once the
 * first is linked); `architectures` says which collisions block each one's link.
 */
export type AdoptionOutput = {
  elements: AdoptionElementOutput[]
  relations: AdoptionRelationOutput[]
  collisions: AdoptionCollisionOutput[]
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

/** Shape returned by `POST /architectures/:id/model-link`: the write back's warnings. */
export type ArchitectureLinkOutput = {
  architectureId: number
  modelLinked: true
  problems: ModelProblem[]
}
