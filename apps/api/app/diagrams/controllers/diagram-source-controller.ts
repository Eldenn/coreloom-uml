import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { formatDiagramText, validateDiagram } from '@coreloom-uml/uml'
import {
  ARCHITECTURE_NOT_FOUND,
  findOwnedArchitecture,
} from '#app/architectures/services/owned-architecture'
import { serializeDiagram } from '#app/diagrams/serializers/diagram-serializer'
import { checkDiagramText, invalidDiagram } from '#app/diagrams/services/diagram-content'
import {
  DIAGRAM_CHANGED,
  DIAGRAM_NOT_FOUND,
  findArchitectureDiagram,
  touchArchitecture,
} from '#app/diagrams/services/owned-diagram'
import {
  showDiagramSourceInput,
  updateDiagramSourceInput,
} from '#app/diagrams/validators/diagrams-input'
import type {
  DiagramSourceOutput,
  DiagramSourceSavedOutput,
} from '#app/diagrams/validators/diagrams-output'
import {
  hydrateContent,
  invalidLinkedView,
  linkAfterSave,
  linkOfLocked,
  loadViewLink,
  lockViewSave,
  syncView,
} from '#app/model/services/linked-views'
import { indexViews } from '#app/model/services/view-index'

/**
 * A diagram read and written as text — Mermaid, PlantUML or JSON — for tools
 * and agents that work on text rather than on the editor's JSON. The stored
 * content stays the UML JSON; the text is converted on the way in and out.
 */
export default class DiagramSourceController {
  async show({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const architecture = await findOwnedArchitecture(params.id, user)
    if (!architecture) return response.notFound(ARCHITECTURE_NOT_FOUND)
    const diagram = await findArchitectureDiagram(architecture, params.diagramId)
    if (!diagram) return response.notFound(DIAGRAM_NOT_FOUND)

    const { format = diagram.format } = await request.validateUsing(showDiagramSourceInput)
    const link = await loadViewLink(architecture, { owner: user })
    let source = ''
    if (diagram.content) {
      // Content saved before the API checked it may not match the schema: say so, don't guess.
      const { diagram: spec, problems } = validateDiagram(diagram.content)
      if (!spec) return response.unprocessableEntity(invalidDiagram(problems))
      source = formatDiagramText(hydrateContent(spec, link), format)
    }

    const output: DiagramSourceOutput = {
      id: diagram.id,
      kind: diagram.kind,
      format,
      source,
      version: diagram.version,
      modelRevision: link?.modelRevision ?? null,
    }
    return response.ok(output)
  }

  /** Replaces the content with the diagram read from the text; its kind becomes the diagram's. */
  async update({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const owned = await findOwnedArchitecture(params.id, user)
    if (!owned) return response.notFound(ARCHITECTURE_NOT_FOUND)
    if (!(await findArchitectureDiagram(owned, params.diagramId))) {
      return response.notFound(DIAGRAM_NOT_FOUND)
    }

    const { source, format, version, force, modelRevision } =
      await request.validateUsing(updateDiagramSourceInput)
    const checked = checkDiagramText(source, format)
    if (!checked.diagram) return response.unprocessableEntity(invalidDiagram(checked.problems))
    const content = checked.diagram

    // Locked like a content save (project for a linked view, architecture, then the view), so a
    // model write sits in the same transaction and never interleaves with another save.
    return db.transaction(async (trx) => {
      const { architecture, project } = await lockViewSave(owned, user, trx)
      const diagram = await architecture
        .related('diagrams')
        .query()
        .where('id', params.diagramId)
        .forUpdate()
        .first()
      if (!diagram) return response.notFound(DIAGRAM_NOT_FOUND)

      // RM-16, as for a content save: a stale version is refused unless forced.
      const stale = version !== diagram.version
      if (stale && !force) {
        const link = await linkOfLocked(project, trx)
        return response.conflict({
          error: DIAGRAM_CHANGED,
          diagram: serializeDiagram(diagram, link),
        })
      }
      const synced = await syncView(
        project,
        { view: content, base: diagram.content, modelRevision, forced: stale },
        trx,
      )
      if (!synced.ok) return response.unprocessableEntity(invalidLinkedView(synced.problems))

      diagram.content = content
      diagram.kind = content.kind
      diagram.format = checked.format
      diagram.version += 1
      await diagram.save()
      await indexViews(project?.id ?? null, [diagram], trx)
      await touchArchitecture(architecture)

      const output: DiagramSourceSavedOutput = {
        diagram: serializeDiagram(diagram, await linkAfterSave(synced, project, trx)),
        problems: checked.problems,
        modelProblems: synced.problems,
      }
      return response.ok(output)
    })
  }
}
