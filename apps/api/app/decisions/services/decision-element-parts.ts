import db from '@adonisjs/lucid/services/db'
import { elementPartLabel, type UmlSpec } from '@coreloom-uml/uml'
import { DECISION_LIMITS, type DecisionPartRef } from '#app/decisions/constants/decision'
import type Decision from '#app/decisions/models/decision'
import { partIdentity } from '#app/decisions/services/decision-elements'
import { MODEL_VIEW_ELEMENTS } from '#app/model/services/view-index'

/*
 * The export file carries no architecture model yet (PR 8 adds it, with a decision's elements by
 * `ref`): until then, an element a decision names is written as the `element` part it was before
 * its conversion, taken from a view of the project that draws it (`model_view_elements`, the first
 * by architecture then position), by the line the stored view names it with. The file's views are
 * the stored ones, so the part names what the imported view shows. An element no view draws, or
 * past `DECISION_LIMITS.parts` parts, is left out.
 */

type Drawn = { element_id: number; diagram_id: number; content: UmlSpec | null }

/** The parts of each decision of `projectId` (by id), its elements written back as parts. */
export async function partsWithElements(
  projectId: number,
  decisions: readonly Decision[],
): Promise<Map<number, DecisionPartRef[]>> {
  const elementIds = [...new Set(decisions.flatMap((d) => d.elements.map((e) => e.id)))]
  const drawn: Drawn[] = elementIds.length
    ? await db
        .from(MODEL_VIEW_ELEMENTS)
        .join('diagrams', 'diagrams.id', `${MODEL_VIEW_ELEMENTS}.diagram_id`)
        .join('architectures', 'architectures.id', 'diagrams.architecture_id')
        .where('architectures.project_id', projectId)
        .whereIn(`${MODEL_VIEW_ELEMENTS}.element_id`, elementIds)
        .orderBy('architectures.id', 'asc')
        .orderBy('diagrams.position', 'asc')
        .orderBy('diagrams.id', 'asc')
        .select(
          `${MODEL_VIEW_ELEMENTS}.element_id`,
          'diagrams.id as diagram_id',
          'diagrams.content',
        )
    : []

  const asPart = new Map<number, DecisionPartRef>()
  for (const decision of decisions)
    for (const element of decision.elements) {
      if (asPart.has(element.id)) continue
      for (const row of drawn) {
        if (row.element_id !== element.id || row.content === null) continue
        const label = elementPartLabel(row.content, element.key)
        if (label === null) continue
        asPart.set(element.id, { diagramId: row.diagram_id, type: 'element', label })
        break
      }
    }

  return new Map(
    decisions.map((decision) => {
      const parts = new Map(
        decision.parts.map(({ diagramId, type, label }) => {
          const part = { diagramId, type, label }
          return [partIdentity(part), part] as const
        }),
      )
      for (const element of decision.elements) {
        const part = asPart.get(element.id)
        if (part && parts.size < DECISION_LIMITS.parts) parts.set(partIdentity(part), part)
      }
      return [decision.id, [...parts.values()]] as const
    }),
  )
}
