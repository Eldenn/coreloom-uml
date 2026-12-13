import type { AdoptionCollision, AdoptionViewRef } from '@coreloom-uml/uml'
import type { AdoptionAnalysis } from '#app/model/services/model-adoption'
import type {
  AdoptionCollisionOutput,
  AdoptionOutput,
  AdoptionViewRefOutput,
} from '#app/model/validators/model-adoption-output'

/** `adoptionPlan` names rows by text ids; the answer gives them back as the numbers they are. */
function viewRef(ref: AdoptionViewRef): AdoptionViewRefOutput {
  return {
    architectureId: Number(ref.architectureId),
    architectureTitle: ref.architectureTitle,
    diagramId: Number(ref.diagramId),
    title: ref.title,
  }
}

function viewed<T extends { views: AdoptionViewRef[] }>(item: T) {
  const { views, ...rest } = item
  return { ...rest, views: views.map(viewRef) }
}

export function serializeAdoptionCollision(collision: AdoptionCollision): AdoptionCollisionOutput {
  return { ...collision, variants: collision.variants.map(viewed) }
}

export function serializeAdoption({ plan, architectures }: AdoptionAnalysis): AdoptionOutput {
  return {
    elements: plan.elements.map(viewed),
    relations: plan.relations.map(viewed),
    collisions: plan.collisions.map(serializeAdoptionCollision),
    differences: plan.differences.map((difference) => ({
      ...difference,
      values: difference.values.map(viewed),
    })),
    invalidIds: plan.invalidIds.map(viewed),
    participants: plan.participants.map(viewed),
    unreadableViews: plan.unreadableViews.map(viewRef),
    architectures: architectures.map(({ architecture, viewCount, collisions }) => ({
      id: architecture.id,
      title: architecture.title,
      viewCount,
      collisions,
    })),
  }
}
