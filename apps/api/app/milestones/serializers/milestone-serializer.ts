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
 * `current`: the model the architecture's views are read through now (`loadViewLink`), or null
 * when they are not linked; the kept model is compared with it.
 */
export function serializeMilestoneDetail(
  milestone: Milestone,
  current: ArchitectureModel | null,
): MilestoneDetailOutput {
  const model = milestone.model ?? null
  return {
    ...serializeMilestone(milestone),
    diagrams: milestone.diagrams,
    model,
    modelDelta: model && current ? modelDelta(model, current) : null,
  }
}
