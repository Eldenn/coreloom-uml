import type { ArchitectureModel, ModelDelta } from '@coreloom-uml/uml'
import type { MilestoneDiagram } from '#app/milestones/models/milestone'
import type { Paginated } from '#app/shared/pagination/paginate'

/** A row of an architecture's milestones: no view content. */
export type MilestoneOutput = {
  id: number
  architectureId: number
  name: string
  diagramCount: number
  createdAt: string
}

/**
 * A milestone with the views it keeps, in display order, and the project's model it kept (null
 * when it kept none). `modelDelta`: what changed in the model from the milestone to now, while
 * the architecture is still linked; null otherwise.
 */
export type MilestoneDetailOutput = MilestoneOutput & {
  diagrams: MilestoneDiagram[]
  model: ArchitectureModel | null
  modelDelta: ModelDelta | null
}

/** Shape returned by `GET /architectures/:id/milestones`. */
export type MilestonesListOutput = Paginated<MilestoneOutput>
