import type Architecture from '#app/architectures/models/architecture'
import { hydrateContent, type ViewLink } from '#app/model/services/linked-views'
import { readAccessCode, shareLink } from '#app/sharing/services/sharing'
import type {
  SharedArchitectureOutput,
  SharingOutput,
} from '#app/sharing/validators/sharing-output'

export function serializeSharing(architecture: Architecture): SharingOutput {
  return {
    visibility: architecture.visibility,
    link: shareLink(architecture),
    code: readAccessCode(architecture),
  }
}

/**
 * Expects `diagrams` preloaded, ordered by position. `link`: the model its views are read
 * through, evaluated for the owner (a visitor has no account), null when they are not linked.
 */
export function serializeSharedArchitecture(
  architecture: Architecture,
  link: ViewLink | null,
): SharedArchitectureOutput {
  return {
    title: architecture.title,
    description: architecture.description,
    updatedAt: architecture.updatedAt.toISO() ?? '',
    diagrams: architecture.diagrams.map((diagram) => ({
      id: diagram.id,
      title: diagram.title,
      kind: diagram.kind,
      content: hydrateContent(diagram.content, link),
      position: diagram.position,
    })),
  }
}
