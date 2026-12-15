import type Diagram from '#app/diagrams/models/diagram'
import type { DiagramOutput } from '#app/diagrams/validators/diagrams-output'
import { hydrateContent, type ViewLink } from '#app/model/services/linked-views'

/**
 * `link`: the model the diagram's architecture reads its views through (`loadViewLink`), or null
 * when they are not linked: the content is then served as stored.
 */
export function serializeDiagram(diagram: Diagram, link: ViewLink | null): DiagramOutput {
  return {
    id: diagram.id,
    title: diagram.title,
    kind: diagram.kind,
    format: diagram.format,
    content: hydrateContent(diagram.content, link),
    position: diagram.position,
    version: diagram.version,
    modelRevision: link?.modelRevision ?? null,
    updatedAt: diagram.updatedAt.toISO() ?? '',
  }
}
