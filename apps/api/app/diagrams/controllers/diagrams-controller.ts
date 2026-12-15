import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Architecture from '#app/architectures/models/architecture'
import {
  ARCHITECTURE_NOT_FOUND,
  findOwnedArchitecture,
} from '#app/architectures/services/owned-architecture'
import { DiagramFormat } from '#app/diagrams/constants/diagram'
import { serializeDiagram } from '#app/diagrams/serializers/diagram-serializer'
import {
  checkDiagramText,
  checkDiagramValue,
  invalidDiagram,
} from '#app/diagrams/services/diagram-content'
import {
  DIAGRAM_CHANGED,
  DIAGRAM_NOT_FOUND,
  findArchitectureDiagram,
  touchArchitecture,
} from '#app/diagrams/services/owned-diagram'
import { createDiagramInput, updateDiagramInput } from '#app/diagrams/validators/diagrams-input'
import type {
  DiagramCreatedOutput,
  DiagramSavedOutput,
} from '#app/diagrams/validators/diagrams-output'
import {
  invalidLinkedView,
  linkAfterSave,
  linkOfLocked,
  lockViewSave,
  syncView,
  type ViewSyncResult,
} from '#app/model/services/linked-views'
import { indexViews } from '#app/model/services/view-index'

/** The diagrams (views) of an architecture the signed-in user owns. */
export default class DiagramsController {
  /** Empty, or read from `source` (Mermaid, PlantUML or JSON text): then a 422 lists its problems. */
  async store({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const owned = await findOwnedArchitecture(params.id, user, { withDiagrams: true })
    if (!owned) return response.notFound(ARCHITECTURE_NOT_FOUND)

    const { title, kind, source, format } = await request.validateUsing(createDiagramInput)
    const checked = source === undefined ? null : checkDiagramText(source, format)
    if (checked && !checked.diagram) {
      return response.unprocessableEntity(invalidDiagram(checked.problems))
    }
    const content = checked?.diagram ?? null
    if (content && kind && content.kind !== kind) {
      return response.unprocessableEntity({
        error: { message: `The text is a ${content.kind} diagram, not a ${kind} diagram.` },
      })
    }

    return db.transaction(async (trx) => {
      const { architecture, project } = await lockViewSave(owned, user, trx)
      // A view of a linked architecture writes what it draws into the model (a new view: no base).
      const synced = content ? await syncView(project, { view: content, base: null }, trx) : null
      if (synced && !synced.ok) {
        return response.unprocessableEntity(invalidLinkedView(synced.problems))
      }

      const position = Math.max(-1, ...owned.diagrams.map((d) => d.position)) + 1
      const diagram = await architecture.related('diagrams').create({
        title,
        kind: content?.kind ?? kind,
        content,
        position,
        // Set here rather than left to the column defaults, which `create` doesn't read back.
        format: checked?.format ?? DiagramFormat.Mermaid,
        version: 1,
      })
      await indexViews(project?.id ?? null, [diagram], trx)
      await touchArchitecture(architecture)

      const output: DiagramCreatedOutput = {
        diagram: serializeDiagram(diagram, await linkAfterSave(synced, project, trx)),
        problems: checked?.problems ?? [],
        modelProblems: synced?.ok ? synced.problems : [],
      }
      return response.created(output)
    })
  }

  async update({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const owned = await findOwnedArchitecture(params.id, user)
    if (!owned) return response.notFound(ARCHITECTURE_NOT_FOUND)
    if (!(await findArchitectureDiagram(owned, params.diagramId))) {
      return response.notFound(DIAGRAM_NOT_FOUND)
    }

    const { title, format, content, version, force, modelRevision } =
      await request.validateUsing(updateDiagramInput)

    // The architecture is locked first (after its project, for a view linked to the model), as
    // the assistant's `applyChange` does: a save and an accepted or undone change on the same view
    // never interleave.
    return db.transaction(async (trx) => {
      const { architecture, project } = await lockViewSave(owned, user, trx)
      const diagram = await architecture
        .related('diagrams')
        .query()
        .where('id', params.diagramId)
        .forUpdate()
        .first()
      if (!diagram) return response.notFound(DIAGRAM_NOT_FOUND)

      let synced: ViewSyncResult | null = null
      if (content !== undefined) {
        // Checked against the shared UML schema (and the 1 MB limit) before anything else.
        const checked = checkDiagramValue(content)
        if (!checked.diagram) return response.unprocessableEntity(invalidDiagram(checked.problems))
        // RM-16: two tabs on one diagram — the later save must not silently win.
        const stale = version !== diagram.version
        if (stale && !force) {
          const link = await linkOfLocked(project, trx)
          return response.conflict({
            error: DIAGRAM_CHANGED,
            diagram: serializeDiagram(diagram, link),
          })
        }
        // Stored as sent; what changed against the stored copy goes to the model.
        synced = await syncView(
          project,
          { view: checked.diagram, base: diagram.content, modelRevision, forced: stale },
          trx,
        )
        if (!synced.ok) return response.unprocessableEntity(invalidLinkedView(synced.problems))
        diagram.content = checked.diagram
        diagram.kind = checked.diagram.kind
        diagram.version += 1
      }
      if (title !== undefined) diagram.title = title
      if (format !== undefined) diagram.format = format
      await diagram.save()
      if (content !== undefined) await indexViews(project?.id ?? null, [diagram], trx)
      await touchArchitecture(architecture)

      const output: DiagramSavedOutput = {
        diagram: serializeDiagram(diagram, await linkAfterSave(synced, project, trx)),
        modelProblems: synced?.ok ? synced.problems : [],
      }
      return response.ok(output)
    })
  }

  /** An architecture keeps at least one diagram (RM-18). */
  async destroy({ params, auth, response }: HttpContext) {
    const owned = await findOwnedArchitecture(params.id, auth.getUserOrFail())
    if (!owned) return response.notFound(ARCHITECTURE_NOT_FOUND)

    // Locked so the count below holds against a concurrent delete (an assistant change included).
    return db.transaction(async (trx) => {
      const architecture = await lockArchitecture(owned.id, trx)
      const diagrams = await architecture.related('diagrams').query().forUpdate()
      const diagram = diagrams.find((d) => d.id === Number(params.diagramId))
      if (!diagram) return response.notFound(DIAGRAM_NOT_FOUND)

      if (diagrams.length === 1) {
        return response.conflict({
          error: { message: 'An architecture keeps at least one diagram.' },
        })
      }

      await diagram.delete()
      await touchArchitecture(architecture)

      return response.noContent()
    })
  }
}

/** The architecture row, locked until the transaction ends. */
function lockArchitecture(id: number, trx: TransactionClientContract) {
  return Architecture.query({ client: trx }).where('id', id).forUpdate().firstOrFail()
}
