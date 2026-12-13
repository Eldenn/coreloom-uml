import { type ArchitectureModel, modelDelta } from '@coreloom-uml/uml'
import type Milestone from '#app/milestones/models/milestone'
import type {
  MilestoneDetailOutput,
  MilestoneOutput,
} from '#app/milestones/validators/milestones-output'

export function serializeMilestone(milestone: Milestone): MilestoneOutput {
  return {
    id: milestone.id,
    architectureId: milestone.architectureId,
    name: milestone.name,
    diagramCount: milestone.diagramCount,
    createdAt: milestone.createdAt.toISO() ?? '',
  }
}

/**
 * `model`: whether `architecture-model` is on for the owner (the kept model is answered only
 * then, like every other reader of the model) and the model the architecture's views are read
 * through now (`loadViewLink`), or null when they are not linked; the kept model is compared with
 * it. `modelDelta` reads a key change as a removal plus an addition: no log of them is kept.
 */
export function serializeMilestoneDetail(
  milestone: Milestone,
  model: { enabled: boolean; current: ArchitectureModel | null },
): MilestoneDetailOutput {
  const kept = model.enabled ? (milestone.model ?? null) : null
  return {
    ...serializeMilestone(milestone),
    diagrams: milestone.diagrams,
    model: kept,
    modelDelta: kept && model.current ? modelDelta(kept, model.current) : null,
  }
}
