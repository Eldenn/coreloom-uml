import type Architecture from '#app/architectures/models/architecture'
import type {
  ArchitectureDetailOutput,
  ArchitectureOutput,
  ArchitectureSummaryOutput,
} from '#app/architectures/validators/architectures-output'
import { serializeDiagram } from '#app/diagrams/serializers/diagram-serializer'
import type { ViewLink } from '#app/model/services/linked-views'

export function serializeArchitecture(architecture: Architecture): ArchitectureOutput {
  return {
    id: architecture.id,
    projectId: architecture.projectId,
    title: architecture.title,
    description: architecture.description,
    visibility: architecture.visibility,
    generatedFrom: architecture.generatedFrom ?? null,
    modelLinked: architecture.projectId !== null && architecture.modelLinkedAt !== null,
    createdAt: architecture.createdAt.toISO() ?? '',
    updatedAt: architecture.updatedAt.toISO() ?? '',
  }
}

/** Expects `diagrams` preloaded, ordered by position. */
export function serializeArchitectureSummary(
  architecture: Architecture,
): ArchitectureSummaryOutput {
  const [first] = architecture.diagrams
  return {
    ...serializeArchitecture(architecture),
    diagramCount: architecture.diagrams.length,
    cover: first ? { kind: first.kind, content: first.content } : null,
  }
}

/**
 * Expects `diagrams` preloaded, ordered by position. `link`: the model its views are read
 * through (`loadViewLink`), null when they are not linked.
 */
export function serializeArchitectureDetail(
  architecture: Architecture,
  link: ViewLink | null,
): ArchitectureDetailOutput {
  return {
    ...serializeArchitecture(architecture),
    diagrams: architecture.diagrams.map((diagram) => serializeDiagram(diagram, link)),
  }
}
